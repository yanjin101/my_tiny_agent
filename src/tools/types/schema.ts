/** JSON Schema 子集 — 工具参数描述 */
export interface ToolSchema {
  type: "object";
  properties: Record<string, PropertyDef>;
  required?: string[];
}

export interface PropertyDef {
  type: "string" | "number" | "integer" | "boolean" | "array" | "object";
  description: string;
  enum?: string[];
  default?: unknown;
  items?: { type: string };
}
