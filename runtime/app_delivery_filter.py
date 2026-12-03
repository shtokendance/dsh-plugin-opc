from __future__ import annotations

import json
import os
import re
from pathlib import Path, PurePosixPath


NOISE_DIR_NAMES = {
    "logs", "log", "tmp", "temp",
    "backups", "backup", "workbench-backups",
    "test-results", "playwright-report", "htmlcov", "coverage",
}

BUILD_OUTPUT_DIR_NAMES = {"dist", "build", "out"}
SOURCE_DIR_NAMES = {"src", "src-web", "app", "pages", "client", "frontend", "web"}

NOISE_SUFFIXES = {
    ".log", ".old", ".bak", ".tmp", ".swp", ".swo", ".orig", ".rej", ".dmp", ".pid",
    ".ldb", ".pma", ".binarypb", ".baj", ".baf", ".journal",
    ".pyc", ".pyo", ".class", ".o", ".obj",
    ".exe", ".dll", ".so", ".dylib", ".dmg", ".pkg", ".msi",
    ".zip", ".tar", ".gz", ".tgz", ".rar", ".7z",
    ".mp4", ".mov", ".avi", ".mp3", ".wav",
    ".woff", ".woff2", ".ttf", ".eot", ".map",
}

PRESERVED_ANALYSIS_NAMES = {
    ".gitignore", ".dockerignore", ".npmrc", ".yarnrc", ".yarnrc.yml",
}


def is_preserved_analysis_file(rel_path: str) -> bool:
    name = PurePosixPath(rel_path).name
    lower = name.lower()
    if lower in PRESERVED_ANALYSIS_NAMES:
        return True
    if lower == ".env" or lower.startswith(".env."):
        return True
    return False


def _glob_to_regex(pattern: str) -> str:
    out: list[str] = []
    i = 0
    n = len(pattern)
    while i < n:
        ch = pattern[i]
        if ch == "*":
            if i + 1 < n and pattern[i + 1] == "*":
                if i + 2 < n and pattern[i + 2] == "/":
                    out.append("(?:.*/)?")
                    i += 3
                else:
                    out.append(".*")
                    i += 2
            else:
                out.append("[^/]*")
                i += 1
        elif ch == "?":
            out.append("[^/]")
            i += 1
        elif ch == "[":
            j = i + 1
            if j < n and pattern[j] in ("!", "^"):
                j += 1
            if j < n and pattern[j] == "]":
                j += 1
            while j < n and pattern[j] != "]":
                j += 1
            if j >= n:
                out.append(re.escape(ch))
                i += 1
            else:
                inner = pattern[i + 1:j]
                if inner.startswith("!"):
                    inner = "^" + inner[1:]
                out.append("[" + inner + "]")
                i = j + 1
        else:
            out.append(re.escape(ch))
            i += 1
    return "".join(out)


class _IgnoreRule:
    def __init__(self, base: str, raw: str):
        self.base = base
        line = raw.rstrip("\r\n")
        self.negated = False
        self.dir_only = False
        self.anchored = False
        self.regex: re.Pattern[str] | None = None
        self.clean_dir_prefix: str | None = None

        stripped = line.strip()
        if not stripped or stripped.startswith("#"):
            return
        if stripped.startswith("!"):
            self.negated = True
            stripped = stripped[1:]
        if not stripped:
            return
        if stripped.endswith("/"):
            self.dir_only = True
            stripped = stripped.rstrip("/")
        if stripped.startswith("/"):
            self.anchored = True
            stripped = stripped.lstrip("/")
        elif "/" in stripped:
            self.anchored = True
        if not stripped:
            return

        if not self.negated and self.dir_only and not any(c in stripped for c in "*?["):
            prefix = f"{base}/{stripped}" if base else stripped
            self.clean_dir_prefix = prefix.strip("/")

        body = _glob_to_regex(stripped)
        if self.anchored:
            expr = f"^{body}(?:/.*)?$" if self.dir_only else f"^{body}(?:/.*)?$"
        else:
            expr = f"^(?:.*/)?{body}(?:/.*)?$"
        self.regex = re.compile(expr)
        if self.dir_only:
            dir_expr = f"^{body}$" if self.anchored else f"^(?:.*/)?{body}$"
            self.dir_exact_regex: re.Pattern[str] | None = re.compile(dir_expr)
            sub_expr = f"^{body}/.*$" if self.anchored else f"^(?:.*/)?{body}/.*$"
            self.dir_sub_regex: re.Pattern[str] | None = re.compile(sub_expr)
        else:
            self.dir_exact_regex = None
            self.dir_sub_regex = None

    def matches(self, rel_path: str, is_dir: bool) -> bool:
        if self.regex is None:
            return False
        if self.base:
            prefix = self.base + "/"
            if not rel_path.startswith(prefix):
                return False
            sub = rel_path[len(prefix):]
        else:
            sub = rel_path
        if self.dir_only:
            if is_dir and self.dir_exact_regex and self.dir_exact_regex.match(sub):
                return True
            if self.dir_sub_regex and self.dir_sub_regex.match(sub):
                return True
            return False
        return bool(self.regex.match(sub))


class IgnoreMatcher:
    def __init__(self, rules: list[_IgnoreRule] | None = None):
        self.rules = rules or []
        self.has_negations = any(r.negated for r in self.rules)

    @classmethod
    def from_source(
        cls,
        source_dir: Path | None,
        excluded_dirs: set[str] | None = None,
        include_dockerignore: bool = False,
    ) -> "IgnoreMatcher":
        if source_dir is None or not source_dir.is_dir():
            return cls([])
        skip = excluded_dirs or set()
        target_names = (".gitignore", ".dockerignore") if include_dockerignore else (".gitignore",)
        ignore_files: list[tuple[int, str, Path]] = []
        for parent, dirs, names in os.walk(source_dir, followlinks=False):
            rel_parent = Path(parent).relative_to(source_dir).as_posix()
            base = "" if rel_parent == "." else rel_parent
            depth = 0 if not base else base.count("/") + 1
            for fname in target_names:
                if fname in names:
                    p = Path(parent) / fname
                    if p.is_file() and not p.is_symlink():
                        ignore_files.append((depth, base, p))
            dirs[:] = sorted(
                d for d in dirs
                if d not in skip and not d.startswith(".") and d.lower() not in NOISE_DIR_NAMES
                and not (Path(parent) / d).is_symlink()
            )
        ignore_files.sort(key=lambda item: (item[0], item[1], item[2].name))
        rules: list[_IgnoreRule] = []
        for _, base, path in ignore_files:
            try:
                text = path.read_text(encoding="utf-8", errors="ignore")
            except OSError:
                continue
            for line in text.splitlines():
                rule = _IgnoreRule(base, line)
                if rule.regex is not None:
                    rules.append(rule)
        return cls(rules)

    def is_ignored(self, rel_path: str, is_dir: bool = False) -> bool:
        ignored = False
        for rule in self.rules:
            if rule.matches(rel_path, is_dir):
                ignored = not rule.negated
        return ignored

    def is_explicitly_kept(self, rel_path: str, is_dir: bool = False) -> bool:
        matched_negated = False
        for rule in self.rules:
            if rule.matches(rel_path, is_dir):
                matched_negated = rule.negated
        return matched_negated

    def matched_dir_prefix(self, rel_path: str) -> str | None:
        matched: str | None = None
        for rule in self.rules:
            if rule.matches(rel_path, False):
                if rule.negated:
                    matched = None
                elif rule.clean_dir_prefix:
                    matched = rule.clean_dir_prefix
        return matched


def classify_analysis_noise(rel_path: str, matcher: IgnoreMatcher | None = None) -> tuple[str | None, str | None]:
    parts = PurePosixPath(rel_path).parts
    if not parts:
        return None, None
    parents = parts[:-1]
    for idx, part in enumerate(parents):
        if part.startswith("."):
            return "hidden_dir", "/".join(parts[:idx + 1])
    if is_preserved_analysis_file(rel_path):
        return None, None
    if matcher is not None and matcher.is_ignored(rel_path, is_dir=False):
        prefix = matcher.matched_dir_prefix(rel_path)
        if not prefix and parents:
            prefix = parents[0]
        return "gitignore", prefix
    for idx, part in enumerate(parents):
        if part.lower() in NOISE_DIR_NAMES:
            return "noise_dir", "/".join(parts[:idx + 1])
    suffix = PurePosixPath(parts[-1]).suffix.lower()
    if suffix in NOISE_SUFFIXES:
        return "noise_file", parents[0] if parents else parts[-1]
    return None, None


def _collect_dockerfile_copied_dirs(source_dir: Path, files: list[dict]) -> set[str]:
    copied: set[str] = set()
    for item in files:
        rel = item["path"]
        name = PurePosixPath(rel).name.lower()
        if name != "dockerfile" and not name.startswith("dockerfile."):
            continue
        df_path = source_dir / rel
        if not df_path.is_file():
            continue
        try:
            text = df_path.read_text(encoding="utf-8", errors="ignore")
        except OSError:
            continue
        parent = PurePosixPath(rel).parent.as_posix()
        base = "" if parent == "." else parent
        for raw_line in text.splitlines():
            line = raw_line.strip()
            if not line or line.startswith("#"):
                continue
            parts = line.split(None, 1)
            if len(parts) < 2 or parts[0].upper() not in ("COPY", "ADD"):
                continue
            rest = parts[1].strip()
            tokens: list[str] = []
            while rest.startswith("--"):
                flag_split = rest.split(None, 1)
                tokens.append(flag_split[0])
                rest = flag_split[1].strip() if len(flag_split) > 1 else ""
            if any(tok.lower().startswith("--from=") for tok in tokens):
                continue
            if rest.startswith("["):
                try:
                    arr = json.loads(rest)
                    srcs = [str(x) for x in arr[:-1]] if isinstance(arr, list) and len(arr) >= 2 else []
                except ValueError:
                    srcs = []
            else:
                args = rest.split()
                srcs = args[:-1] if len(args) >= 2 else []
            for src in srcs:
                cleaned = src.strip().strip('"').strip("'").lstrip("./").rstrip("/")
                if not cleaned:
                    continue
                resolved = f"{base}/{cleaned}" if base else cleaned
                norm = PurePosixPath(resolved).as_posix().strip("/")
                if norm:
                    copied.add(norm)
                    first = norm.split("/")[0] if not base else f"{base}/{cleaned.split('/')[0]}"
                    copied.add(first.strip("/"))
    return copied


def detect_rebuildable_build_dirs(
    source_dir: Path | None,
    files: list[dict],
    matcher: IgnoreMatcher | None = None,
) -> set[str]:
    if source_dir is None or not source_dir.is_dir():
        return set()
    copied_dirs = _collect_dockerfile_copied_dirs(source_dir, files)
    candidates: dict[str, str] = {}
    for item in files:
        parts = PurePosixPath(item["path"]).parts
        for idx, part in enumerate(parts[:-1]):
            if part.lower() in BUILD_OUTPUT_DIR_NAMES:
                dir_path = "/".join(parts[:idx + 1])
                parent_prefix = "/".join(parts[:idx])
                candidates[dir_path] = parent_prefix
    rebuildable: set[str] = set()
    for dir_path, parent_prefix in candidates.items():
        if matcher is not None and matcher.is_explicitly_kept(dir_path, is_dir=True):
            continue
        if any(c == dir_path or c.startswith(dir_path + "/") for c in copied_dirs):
            continue
        base_dir = source_dir / parent_prefix if parent_prefix else source_dir
        pkg_path = base_dir / "package.json"
        if not pkg_path.is_file():
            continue
        try:
            pkg = json.loads(pkg_path.read_text(encoding="utf-8", errors="ignore"))
        except (OSError, ValueError):
            continue
        scripts = pkg.get("scripts") if isinstance(pkg, dict) else None
        build_cmd = scripts.get("build") if isinstance(scripts, dict) else None
        if not isinstance(build_cmd, str) or not build_cmd.strip():
            continue
        has_source_dir = any((base_dir / s).is_dir() for s in SOURCE_DIR_NAMES)
        if has_source_dir:
            rebuildable.add(dir_path)
    return rebuildable


def filter_analysis_files(files: list[dict], source_dir: Path | None, excluded_dirs: set[str] | None = None) -> tuple[list[dict], dict]:
    matcher = IgnoreMatcher.from_source(source_dir, excluded_dirs)
    rebuildable_dirs = sorted(detect_rebuildable_build_dirs(source_dir, files, matcher))
    kept: list[dict] = []
    buckets: dict[tuple[str, str], int] = {}
    suggested_excludes: set[str] = set()
    total_filtered = 0

    for item in files:
        rel = item["path"]
        reason, group = classify_analysis_noise(rel, matcher)
        if reason is None and rebuildable_dirs:
            for bdir in rebuildable_dirs:
                if rel.startswith(bdir + "/"):
                    reason = "build_output"
                    group = bdir
                    break
        if reason is None:
            kept.append(item)
            continue
        total_filtered += 1
        key_group = group or PurePosixPath(rel).parts[0]
        buckets[(key_group, reason)] = buckets.get((key_group, reason), 0) + 1
        if reason in ("gitignore", "noise_dir", "build_output") and group and not any(p.startswith(".") for p in PurePosixPath(group).parts):
            suggested_excludes.add(group)

    directories = [
        {"path": path, "count": count, "reason": reason}
        for (path, reason), count in sorted(buckets.items(), key=lambda kv: (-kv[1], kv[0][0]))[:30]
    ]
    summary = {
        "total_filtered": total_filtered,
        "directories": directories,
        "suggested_build_exclude": sorted(suggested_excludes)[:40],
    }
    return kept, summary


MAX_FILE_BYTES = 50 * 1024 * 1024
MAX_CODE_FILE_BYTES = MAX_FILE_BYTES
MAX_ASSET_FILE_BYTES = MAX_FILE_BYTES
MAX_DATA_FILE_BYTES = MAX_FILE_BYTES
MAX_PREBUILT_FILE_BYTES = 200 * 1024 * 1024
MAX_PREBUILT_FILE_COUNT = 2
MAX_DIR_FILES = 1000
MAX_TOTAL_FILES = 2500
MAX_TOTAL_BYTES = 100 * 1024 * 1024
MAX_TOTAL_BYTES_WITH_PREBUILT = 250 * 1024 * 1024

ASSET_SUFFIXES = {".png", ".jpg", ".jpeg", ".gif", ".webp", ".svg", ".ico", ".pdf", ".woff", ".woff2", ".ttf", ".otf", ".eot"}
DATA_SUFFIXES = {".db", ".sqlite", ".sqlite3", ".sql", ".json", ".csv", ".jsonl", ".xml"}
PREBUILT_SUFFIXES = {".jar", ".war"}


def _format_mb(size: int) -> str:
    return f"{size / (1024 * 1024):.1f} MB"


def validate_clean_source_limits(kept_files: list[dict]) -> None:
    oversized: list[tuple[int, str, int]] = []
    prebuilt_files: list[str] = []
    dir_counts: dict[str, int] = {}
    total_bytes = 0

    for item in kept_files:
        rel = item["path"]
        size = int(item.get("bytes", 0))
        total_bytes += size
        suffix = PurePosixPath(rel).suffix.lower()
        if suffix in PREBUILT_SUFFIXES:
            limit = MAX_PREBUILT_FILE_BYTES
            prebuilt_files.append(rel)
        else:
            limit = MAX_FILE_BYTES
        if size > limit:
            oversized.append((size, rel, limit))
        parts = PurePosixPath(rel).parts
        for idx in range(1, len(parts)):
            dpath = "/".join(parts[:idx])
            dir_counts[dpath] = dir_counts.get(dpath, 0) + 1

    violations: list[str] = []
    if oversized:
        oversized.sort(reverse=True)
        top_files = "、".join(f"{rel} ({_format_mb(sz)}，上限 {_format_mb(lim)})" for sz, rel, lim in oversized[:5])
        violations.append(f"存在超大单文件：{top_files}")
    if len(prebuilt_files) > MAX_PREBUILT_FILE_COUNT:
        violations.append(f"预构建包数量过多（{len(prebuilt_files)} 个，上限 {MAX_PREBUILT_FILE_COUNT} 个）：{'、'.join(prebuilt_files[:5])}")
    full_dirs = sorted(((cnt, dpath) for dpath, cnt in dir_counts.items() if cnt > MAX_DIR_FILES), reverse=True)
    if full_dirs:
        top_dirs = "、".join(f"{dpath}/ ({cnt} 个文件，上限 {MAX_DIR_FILES})" for cnt, dpath in full_dirs[:5])
        violations.append(f"单目录文件数超限：{top_dirs}")
    if len(kept_files) > MAX_TOTAL_FILES:
        violations.append(f"清洗后总文件数过多（{len(kept_files)} 个，上限 {MAX_TOTAL_FILES} 个）")
    total_limit = MAX_TOTAL_BYTES_WITH_PREBUILT if prebuilt_files else MAX_TOTAL_BYTES
    if total_bytes > total_limit:
        violations.append(f"清洗后源码总大小超限（{_format_mb(total_bytes)}，上限 {_format_mb(total_limit)}）")

    if violations:
        raise ValueError(
            "源码目录体检未通过：" + "；".join(violations) +
            "。请将无关大文件、运行数据、缓存或备份加入 .gitignore 或移出源码目录后重试。"
        )
