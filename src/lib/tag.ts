/** Player tags only use these characters. A typed letter O is always a zero. */
export function parseTag(input: string): string | null {
  const tag = input.trim().toUpperCase().replace(/^#/, "").replaceAll("O", "0");
  return /^[0289PYLQGRJCUV]{3,12}$/.test(tag) ? `#${tag}` : null;
}
