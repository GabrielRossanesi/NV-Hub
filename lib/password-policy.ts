export const minPasswordLength = 15;
export const maxPasswordLength = 128;
export const passwordLengthHint = `Use entre ${minPasswordLength} e ${maxPasswordLength} caracteres.`;

export function validPasswordLength(value: unknown): value is string {
  if (typeof value !== 'string' || value.length > maxPasswordLength * 2) return false;
  const length = Array.from(value).length;
  return length >= minPasswordLength && length <= maxPasswordLength;
}

export function assertPasswordLength(value: unknown): asserts value is string {
  if (!validPasswordLength(value)) throw new Error(passwordLengthHint);
}
