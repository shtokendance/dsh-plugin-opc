import json
import os
import posixpath
import re
import shlex
import shutil
import subprocess
from pathlib import PurePosixPath

from app_delivery.scripts import delivery


SHELLS = {"sh", "bash", "ash", "dash", "ksh", "zsh"}
SCRIPT_SUFFIXES = {".sh", ".bash", ".ash", ".ksh", ".zsh"}


def _docker_arguments(text):
    try:
        if text.startswith("["):
            items = json.loads(text)
            return items if isinstance(items, list) and all(isinstance(item, str) for item in items) else []
        return shlex.split(text)
    except ValueError:
        return []


def _absolute(path, directory):
    if not path or "$" in path or any(mark in path for mark in "*?["):
        return None
    if not path.startswith("/") and directory is None:
        return None
    return posixpath.normpath(path if path.startswith("/") else posixpath.join(directory, path))


def _script_command(arguments, exec_form):
    if not exec_form and arguments and arguments[0] == "exec":
        arguments = arguments[1:]
    if not arguments:
        return None, False, None
    program = posixpath.basename(arguments[0])
    if program not in SHELLS:
        return arguments[0], exec_form, None
    for index, option in enumerate(arguments[1:], 1):
        following = arguments[index + 1] if index + 1 < len(arguments) else None
        if option == "--":
            return following, False, program
        if option.startswith("-"):
            if "c" in option and following:
                nested = _docker_arguments(following)
                if len(nested) >= 2 and nested[0] == "exec" and not re.search(r"[;&|<>\n`$]", following):
                    return nested[1], True, None
                return None, False, None
            if "s" in option:
                return None, False, None
            continue
        return option, False, program
    return None, False, None


def _check_shell_syntax(source, interpreter, diagnostic):
    if interpreter not in {"sh", "bash", "dash"}:
        return
    executable = shutil.which(interpreter, path=os.defpath)
    if executable is None:
        return
    try:
        result = subprocess.run(
            [executable, "-n"], input=source, stdout=subprocess.DEVNULL, stderr=subprocess.PIPE,
            env={"PATH": os.defpath, "LC_ALL": "C"}, timeout=4,
        )
    except subprocess.TimeoutExpired as exc:
        raise ValueError(diagnostic + " 静态语法检查超时，请核对脚本。") from exc
    except OSError:
        return
    if result.returncode:
        line = re.search(rb"\b(?:line )?(\d+):", result.stderr)
        location = f"（第 {line.group(1).decode('ascii')} 行）" if line else ""
        raise ValueError(diagnostic + " Shell 语法检查失败" + location + "。请修正脚本后重新提交。")


def validate_startup_files(source, changes, context_paths=None):
    proposed = {change["path"]: change for change in changes}

    def content(path):
        if path in proposed:
            return proposed[path]["content"].encode("utf-8")
        file = delivery.relative(source, path)
        if file.is_file() and file.stat().st_size <= 2_000_000:
            return file.read_bytes()
        return None

    dockerfile = content("Dockerfile")
    if not dockerfile:
        return
    directory, copies, entrypoint, cmd, last_run = "/", [], None, None, -1
    stages = {}
    alias = None
    text = re.sub(r"\\[ \t]*\r?\n", " ", dockerfile.decode("utf-8-sig", errors="replace"))
    for line_number, line in enumerate(text.splitlines()):
        parts = line.lstrip().split(maxsplit=1)
        if len(parts) != 2:
            continue
        instruction, value = parts[0].upper(), parts[1]
        if instruction == "FROM":
            if alias:
                stages[alias] = directory, copies, entrypoint, cmd, last_run
            image = _docker_arguments(value)
            image = [arg for arg in image if not arg.startswith("--")]
            directory, copies, entrypoint, cmd, last_run = stages.get(image[0].lower() if image else "", ("/", [], None, None, -1))
            copies = list(copies)
            alias = image[-1].lower() if len(image) >= 3 and image[-2].upper() == "AS" else None
        elif instruction == "WORKDIR":
            directory = _absolute(value, directory)
        elif instruction == "RUN":
            last_run = line_number
        elif instruction == "COPY":
            flags = []
            while value.startswith("--") and " " in value:
                flag, value = value.split(maxsplit=1)
                flags.append(flag)
            copy_mode = next((flag.split("=", 1)[1] for flag in flags if flag.startswith("--chmod=")), None)
            args = _docker_arguments(value)
            if len(args) < 2:
                continue
            destination = _absolute(args[-1], directory)
            if destination:
                for item in args[:-1]:
                    if _absolute(item, "/") is None:
                        continue
                    path = posixpath.normpath(item.lstrip("/"))
                    if path == ".." or path.startswith("../"):
                        continue
                    external = any(flag == "--from" or flag.startswith("--from=") for flag in flags)
                    copies.append((path, destination, len(args) > 2 or args[-1].endswith("/"), external, copy_mode, line_number))
        elif instruction in {"ENTRYPOINT", "CMD"}:
            command = (_docker_arguments(value), value.startswith("["))
            if instruction == "ENTRYPOINT":
                entrypoint = command
            else:
                cmd = command

    command, exec_form = entrypoint or cmd or ([], False)
    if entrypoint and not entrypoint[0] and cmd:
        command, exec_form = cmd
    elif entrypoint and exec_form and cmd and cmd[1]:
        command = command + cmd[0]
    script, direct, interpreter = _script_command(command, exec_form)
    if not script:
        return
    path = _absolute(script, directory)
    if not path or (not script.startswith(("/", "./", "../")) and "/" not in script and direct):
        return
    for source_path, destination, to_directory, external, copy_mode, copy_line in reversed(copies):
        if external:
            if path == destination or path.startswith(destination.rstrip("/") + "/"):
                return
            continue
        is_directory = source_path == "." or delivery.relative(source, source_path).is_dir()
        if not is_directory:
            is_directory = any(name.startswith(source_path + "/") for name in proposed)
        if is_directory:
            prefix = destination.rstrip("/") + "/"
            if not path.startswith(prefix):
                continue
            source_file = posixpath.normpath(posixpath.join(source_path, path[len(prefix):]))
        else:
            copied_to = posixpath.join(destination, posixpath.basename(source_path)) if to_directory else destination
            if path != copied_to and path != posixpath.join(destination, posixpath.basename(source_path)):
                continue
            source_file = source_path
        prefix = f"启动入口 {source_file}（容器路径 {path}）"
        looks_like_script = (interpreter is not None or PurePosixPath(path).suffix in SCRIPT_SUFFIXES
                             or PurePosixPath(source_file).suffix in SCRIPT_SUFFIXES)
        original = content(source_file)
        if original is None:
            if looks_like_script and not is_directory and not delivery.relative(source, source_file).is_file():
                raise ValueError(prefix + " 不存在。请核对 Dockerfile 的 COPY 路径。")
            continue
        data = original.removeprefix(b"\xef\xbb\xbf")
        try:
            decoded = json.loads(data) if data.lstrip().startswith((b"[", b'"')) else None
        except (ValueError, UnicodeError):
            decoded = None
        if not looks_like_script and not data.lstrip().startswith(b"#!") and not (
            isinstance(decoded, list) and decoded and isinstance(decoded[0], str) and decoded[0].startswith("#!")
        ):
            return
        if context_paths is not None and source_file not in context_paths:
            raise ValueError(prefix + " 未加入 build_context")
        if isinstance(decoded, (list, str)):
            raise ValueError(prefix + " 被保存成 JSON。请提交完整的 Shell 脚本文本。")
        if data != original or b"\0" in original:
            raise ValueError(prefix + " 含 BOM 或二进制字节。请使用无 BOM 的 UTF-8 文本。")
        if b"\r" in original:
            raise ValueError(prefix + " 使用 CRLF 或 CR 换行。请转换为 LF。")
        if direct and not re.match(rb"^#![ \t]*/\S+", original):
            raise ValueError(prefix + " 缺少位于文件首字节的有效 #! 解释器。")
        if direct:
            interpreters = original.partition(b"\n")[0][2:].split()
            interpreter = posixpath.basename(interpreters[0].decode("ascii", errors="replace"))
            if interpreter == "env" and len(interpreters) == 2:
                interpreter = interpreters[1].decode("ascii", errors="replace")
            if copy_line > last_run:
                file = delivery.relative(source, source_file)
                executable = proposed.get(source_file, {}).get("executable") is True or (file.is_file() and file.stat().st_mode & 0o111)
                if copy_mode is not None:
                    executable = int(copy_mode, 8) & 0o111 if re.fullmatch(r"[0-7]{3,4}", copy_mode) else True
                if not executable:
                    raise ValueError(prefix + " 缺少执行权限。请用 COPY --chmod=755 或在镜像中赋予执行权限。")
        _check_shell_syntax(original, interpreter, prefix)
        return
