// Keep the same input rules in the form and the outbound API.
export function indianMobile(value) {
  if (typeof value!=='string') return ''
  const digits=value.trim().replace(/[ ()-]/g,'')
  const match=/^(?:\+91|91)?([6-9]\d{9})$/.exec(digits)
  return match ? '+91'+match[1] : ''
}
