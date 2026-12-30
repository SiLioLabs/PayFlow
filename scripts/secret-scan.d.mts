export interface SecretFinding {
  path: string;
  line: number;
  rule: string;
  preview: string;
}
export function scanText(path: string, text: string): SecretFinding[];
export function scanFileName(path: string): SecretFinding[];
export function scanFiles(paths: string[]): SecretFinding[];
