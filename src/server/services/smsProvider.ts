import { AppError } from './security.js';

export interface SmsSendResult {
  delivered: boolean;
  provider: 'NETGSM' | 'TWILIO' | 'TEST_MOCK';
  messageId: string;
}

export interface SmsSender {
  sendOtp(phone: string, code: string): Promise<SmsSendResult>;
}

export class ProductionSmsProvider implements SmsSender {
  async sendOtp(phone: string, code: string): Promise<SmsSendResult> {
    const provider = (process.env.SMS_PROVIDER ?? '').trim().toUpperCase();
    const isProd = process.env.NODE_ENV === 'production';

    if (provider === 'NETGSM') {
      const usercode = process.env.NETGSM_USERCODE?.trim();
      const password = process.env.NETGSM_PASSWORD?.trim();
      const msgheader = process.env.NETGSM_MSGHEADER?.trim();
      if (!usercode || !password || !msgheader) {
        throw new AppError(
          503,
          'SMS_PROVIDER_NOT_CONFIGURED',
          'Netgsm SMS sağlayıcı bilgileri (NETGSM_USERCODE, NETGSM_PASSWORD, NETGSM_MSGHEADER) eksik.'
        );
      }

      const params = new URLSearchParams({
        usercode,
        password,
        gsmno: phone.replace(/^\+/, ''),
        message: `ROTA telefon dogrulama kodunuz: ${code}. Bu kodu kimseyle paylasmayiniz.`,
        msgheader,
      });

      const resp = await fetch(`https://api.netgsm.com.tr/sms/send/get/?${params.toString()}`, {
        method: 'GET',
      });
      const bodyText = (await resp.text()).trim();
      // Netgsm returns "00 <jobId>" or "01 <jobId>" or "02 <jobId>" on success
      if (!resp.ok || !/^(00|01|02)\s/.test(bodyText)) {
        throw new AppError(
          502,
          'SMS_DELIVERY_FAILED',
          `SMS sağlayıcısı gönderimi reddetti (Netgsm yanıtı: ${bodyText.slice(0, 40)}).`
        );
      }

      return {
        delivered: true,
        provider: 'NETGSM',
        messageId: bodyText.split(/\s+/)[1] ?? `netgsm_${Date.now()}`,
      };
    }

    if (provider === 'TWILIO') {
      const sid = process.env.TWILIO_ACCOUNT_SID?.trim();
      const token = process.env.TWILIO_AUTH_TOKEN?.trim();
      const from = process.env.TWILIO_FROM_NUMBER?.trim();
      if (!sid || !token || !from) {
        throw new AppError(
          503,
          'SMS_PROVIDER_NOT_CONFIGURED',
          'Twilio SMS sağlayıcı bilgileri (TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, TWILIO_FROM_NUMBER) eksik.'
        );
      }

      const authHeader = Buffer.from(`${sid}:${token}`).toString('base64');
      const form = new URLSearchParams({
        To: phone,
        From: from,
        Body: `ROTA dogrulama kodunuz: ${code}`,
      });

      const resp = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${sid}/Messages.json`, {
        method: 'POST',
        headers: {
          Authorization: `Basic ${authHeader}`,
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: form.toString(),
      });

      if (!resp.ok) {
        throw new AppError(
          502,
          'SMS_DELIVERY_FAILED',
          `SMS sağlayıcısı gönderimi reddetti (HTTP ${resp.status}).`
        );
      }
      const data = (await resp.json()) as { sid?: string };
      return {
        delivered: true,
        provider: 'TWILIO',
        messageId: data.sid ?? `twilio_${Date.now()}`,
      };
    }

    if (isProd) {
      throw new AppError(
        503,
        'SMS_PROVIDER_NOT_CONFIGURED',
        'Üretim ortamında gerçek SMS sağlayıcısı (SMS_PROVIDER=NETGSM veya TWILIO) yapılandırılmamış.'
      );
    }

    return {
      delivered: true,
      provider: 'TEST_MOCK',
      messageId: `mock_sms_${Date.now()}`,
    };
  }
}

export const defaultSmsSender = new ProductionSmsProvider();
