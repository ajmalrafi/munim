import {listCampaigns} from '../src/sarvam/campaign.js'

try {
  const campaigns=await listCampaigns()
  if (campaigns.length) console.table(campaigns)
  else console.log('Workspace reachable. Create a dedicated outbound campaign in Voice Agents.')
} catch (error) {
  console.error(error.message)
  process.exitCode=1
}
