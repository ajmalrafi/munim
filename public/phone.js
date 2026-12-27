// Keep the same input rules in the form and the outbound API.
export function indianMobile(value) {
  if (typeof value!=='string') return ''
  const digits=value.trim().replace(/[\p{Zs}()–-]/gu,'')
  const match=/^(?:\+91|91|0)?([6-9]\d{9})$/.exec(digits)
  return match ? '+91'+match[1] : ''
}

export function mobileList(text) {
  const entries=text.split(/[,;\n]+/).map(s=>s.trim()).filter(Boolean)
  const numbers=entries.map(indianMobile)
  if (numbers.includes('')) throw Error('Enter a valid Indian mobile number on each line.')
  if (numbers.length!==new Set(numbers).size) throw Error('Remove duplicate mobile numbers.')
  if (numbers.length>5) throw Error('Choose up to five recipients.')
  return numbers
}

// Ask for phone numbers only. Never silently include every number on a contact.
export async function pickMobiles(contacts) {
  const picked=await contacts.select(['tel'],{multiple:true})
  return [...new Set(picked.flatMap(contact=>contact.tel||[]).map(indianMobile).filter(Boolean))]
}

// Mask Indian mobiles in demo text without changing the stored dialing data.
export function maskMobiles(text) {
  return text.replace(/(?<!\d)(?:(?:\+?91|0)[\p{Zs}()\u2013-]*)?([6-9](?:[\p{Zs}()\u2013-]*\d){9})(?!\d)/gu,
    (_,mobile)=>'+91 XXXXXX'+mobile.replace(/\D/g,'').slice(-4))
}
