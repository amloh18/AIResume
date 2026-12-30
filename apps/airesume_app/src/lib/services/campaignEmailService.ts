import EmailCampaign from '@/models/admin/EmailCampaign';
import { getWorkerHealthUrl } from '@/lib/worker-health';
import { getCronSecrets } from '@/lib/auth/cronAuth';

interface SendResult {
  success: boolean;
  totalSent: number;
  totalFailed: number;
  errors?: string[];
  campaignId: string;
}

/**
 * Web-app stub: public web app NEVER sends bulk email campaigns directly.
 * Triggers private resumebuilder-worker when invoked.
 */
export class CampaignEmailService {
  async sendCampaign(campaignId: string, _isDryRun = false, _adminUser?: any): Promise<SendResult> {
    const workerUrl = getWorkerHealthUrl();
    const secret = getCronSecrets()[0];
    if (workerUrl && secret) {
      await fetch(`${workerUrl}/trigger/campaigns`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${secret}` },
        signal: AbortSignal.timeout(5000),
      }).catch(() => {});
    }
    const camp = await EmailCampaign.findById(campaignId).select('targetedUserCount').lean() as any;
    return {
      success: Boolean(camp),
      totalSent: 0,
      totalFailed: 0,
      campaignId,
    };
  }
}

export default new CampaignEmailService();
