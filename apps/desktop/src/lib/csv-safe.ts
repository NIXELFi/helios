/** A spreadsheet runs a cell that begins like a formula, whoever typed it. An
 *  apostrophe in front makes it text. Numbers, negative ones too, stay
 *  numbers, and a lone sign ("-" is a unit) stays as it is. */
export function noFormula(s: string): string {
  return /^[=+\-@\t\r]/.test(s) && !/^[+-]$/.test(s) && !/^[+-]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$/i.test(s) ? `'${s}` : s;
}
