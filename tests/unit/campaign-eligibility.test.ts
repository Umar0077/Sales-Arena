import { it, expect } from "vitest";
import { SAFEQUOTE_CAMPAIGN, matchesLeaderboardCampaign } from "@/shared/sales/campaign-eligibility";
import { mapCloserToAgent } from "@/backend/safequote/mapper";
it("preserves Daily Arena source campaign and exact campaign restrictions", () => {
  const agent=mapCloserToAgent({userCode:"FIX-A",name:"Fixture A",rank:1,submitted:3,validated:2,returned:0,rejected:0,closeRate:66.7,premiumTotal:0,premiumAverage:0});
  expect(agent.campaignId).toBe(SAFEQUOTE_CAMPAIGN.id);
  expect(matchesLeaderboardCampaign(null,agent.campaignId)).toBe(true);
  expect(matchesLeaderboardCampaign("cmp_fe",agent.campaignId)).toBe(true);
  expect(matchesLeaderboardCampaign("other",agent.campaignId)).toBe(false);
  expect(matchesLeaderboardCampaign("CMP_FE",agent.campaignId)).toBe(false);
});
