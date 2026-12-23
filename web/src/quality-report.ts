// Only diagnostic evidence, no credential-bearing URLs or obvious secret material.
export function writeDiagnostic(value:unknown):string{
  return String(value??'').slice(0,4000)
    .replace(/([?&](?:k|r|token|key|resume|secret|invite|pass)=)[^\s&#"']+/gi,'$1[redacted]')
    .replace(/\b(?:Bearer|Basic)\s+[\w.+/=-]+/gi,'[redacted authorization]')
    .replace(/\b(?:sk-[\w-]{16,}|gk_[\w-]{16,}|gh[pousr]_[\w-]{20,}|AKIA[0-9A-Z]{16}|AIza[\w-]{35})\b/g,'[redacted key]')
    .replace(/\b0x[0-9a-f]{64}\b/gi,'[redacted private key]')
    .replace(/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*/g,'[redacted private key]');
}
