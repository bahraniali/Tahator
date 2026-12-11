/**
 * What the agreement panels need to know about the agreement they sit in: its id and whether it is still live.
 *
 * Rules: panels load their own data by the id; they never read the agreement's lifecycle from here.
 * Never: carries permissions (the server decides them).
 */
export interface CaseRef { id: number; status: string }
