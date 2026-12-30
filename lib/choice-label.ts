// Short, stable reference even when equal names fall on different result pages.
export function choiceLabel(name: string, id?: string) {
  if (!id) return name;
  let hash = 2166136261;
  for (let i = 0; i < id.length; i++) hash = Math.imul(hash ^ id.charCodeAt(i), 16777619);
  return `${name} · #${(hash >>> 0).toString(36).toUpperCase().padStart(6, '0')}`;
}
