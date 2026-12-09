export const OPC_MAIN_PANEL_SESSION_ID = 'opc-main-panel'

export const DELIVERY_SESSION_IDLE_MS = 3_600_000
export const DELIVERY_DRAFT_RETENTION_MS = 7 * 24 * DELIVERY_SESSION_IDLE_MS

export function isDeliveryConversationId(sessionId: string): boolean {
  return /^(?:session-)?[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(sessionId)
}
