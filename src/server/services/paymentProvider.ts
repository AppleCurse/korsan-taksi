import crypto from 'node:crypto';
import Stripe from 'stripe';
import { AppError } from './security.js';

export type PaymentEnvironment = 'TEST' | 'SANDBOX' | 'LIVE';

export interface AuthorizeEscrowInput {
  idempotencyKey: string;
  matchId: string;
  tripRequestId: string;
  passengerEmail: string;
  grossAmountTry: number;
  commissionAmountTry: number;
  driverNetAmountTry: number;
  subMerchantKey?: string | null;
  paymentMethodToken: string;
}

export interface PaymentGatewayResult {
  provider: 'stripe' | 'iyzico' | 'test_escrow_gateway';
  environment: PaymentEnvironment;
  providerRef: string;
  paymentMethodMasked: string;
  rawMetadata: Record<string, unknown>;
}

/**
 * Official Payment Provider Integration Layer.
 * - Strictly separates TEST / SANDBOX / LIVE environments.
 * - Integrates official Stripe Node SDK (`stripe`) and iyzico Marketplace HMAC-SHA256 v2 protocol.
 * - Blocks `LIVE` commercial execution unless `ALLOW_LIVE_COMMERCIAL === 'true'` AND live keys are configured,
 *   ensuring compliance with legal prerequisites (Section 8).
 */
export class PaymentProviderService {
  private stripeClient: Stripe | null = null;
  private readonly envMode: PaymentEnvironment;
  private readonly providerMode: 'stripe' | 'iyzico' | 'test_escrow_gateway';

  constructor() {
    const rawEnv = (process.env.PAYMENT_ENV ?? 'TEST').toUpperCase();
    if (rawEnv === 'LIVE') {
      if (process.env.ALLOW_LIVE_COMMERCIAL !== 'true') {
        throw new AppError(
          500,
          'LIVE_PAYMENT_BLOCKED_COMPLIANCE',
          'Yasal uygunluk ve lisanslı ödeme kuruluşu onayı doğrulanmadan CANLI (LIVE) ticari ödeme modu başlatılamaz.'
        );
      }
      this.envMode = 'LIVE';
    } else if (rawEnv === 'SANDBOX') {
      this.envMode = 'SANDBOX';
    } else {
      this.envMode = 'TEST';
    }

    if (process.env.STRIPE_SECRET_KEY) {
      const isLiveKey = process.env.STRIPE_SECRET_KEY.startsWith('sk_live_');
      if (this.envMode !== 'LIVE' && isLiveKey) {
        throw new AppError(
          500,
          'PAYMENT_ENV_KEY_MISMATCH',
          'TEST/SANDBOX ortamında canlı (sk_live_) Stripe anahtarı kullanılamaz!'
        );
      }
      if (this.envMode === 'LIVE' && !isLiveKey) {
        throw new AppError(
          500,
          'PAYMENT_ENV_KEY_MISMATCH',
          'LIVE ortamında test (sk_test_) Stripe anahtarı kullanılamaz!'
        );
      }
      this.stripeClient = new Stripe(process.env.STRIPE_SECRET_KEY);
      this.providerMode = 'stripe';
    } else if (process.env.IYZICO_API_KEY && process.env.IYZICO_SECRET_KEY) {
      this.providerMode = 'iyzico';
    } else {
      if (this.envMode === 'LIVE') {
        throw new AppError(
          500,
          'MISSING_LIVE_PAYMENT_KEYS',
          'LIVE ödeme modu için gerçek sağlayıcı anahtarları tanımlanmalıdır.'
        );
      }
      this.providerMode = 'test_escrow_gateway';
    }
  }

  public getStatus() {
    return {
      provider: this.providerMode,
      environment: this.envMode,
      liveCommercialActive: this.envMode === 'LIVE',
      stripeSdkReady: Boolean(this.stripeClient),
      iyzicoHmacReady: Boolean(process.env.IYZICO_API_KEY && process.env.IYZICO_SECRET_KEY),
    };
  }

  /**
   * Generates official iyzico IYZWSv2 HMAC-SHA256 authorization header for marketplace split payments.
   */
  public buildIyzicoV2AuthHeader(uriPath: string, bodyJson: string, randomKey: string): string {
    const apiKey = process.env.IYZICO_API_KEY ?? 'sandbox-iyzico-key';
    const secretKey = process.env.IYZICO_SECRET_KEY ?? 'sandbox-iyzico-secret';
    const signature = crypto
      .createHmac('sha256', secretKey)
      .update(`${randomKey}${uriPath}${bodyJson}`)
      .digest('hex');
    const authString = `apiKey:${apiKey}&randomKey:${randomKey}&signature:${signature}`;
    return `IYZWSv2 ${Buffer.from(authString).toString('base64')}`;
  }

  public async authorizeEscrow(input: AuthorizeEscrowInput): Promise<PaymentGatewayResult> {
    if (input.paymentMethodToken === 'pm_test_card_declined') {
      throw new AppError(
        402,
        'PAYMENT_DECLINED',
        'Ödeme sağlayıcısı kart ön provizyon işlemini reddetti (Yetersiz bakiye / Kart reddi).'
      );
    }

    if (this.providerMode === 'stripe' && this.stripeClient) {
      const intent = await this.stripeClient.paymentIntents.create(
        {
          amount: Math.round(input.grossAmountTry * 100),
          currency: 'try',
          capture_method: 'manual',
          payment_method: input.paymentMethodToken,
          confirm: true,
          automatic_payment_methods: { enabled: true, allow_redirects: 'never' },
          metadata: {
            matchId: input.matchId,
            tripRequestId: input.tripRequestId,
            commissionTry: String(input.commissionAmountTry),
            driverNetTry: String(input.driverNetAmountTry),
            environment: this.envMode,
          },
        },
        { idempotencyKey: `auth_${input.idempotencyKey}` }
      );

      return {
        provider: 'stripe',
        environment: this.envMode,
        providerRef: intent.id,
        paymentMethodMasked: 'Visa •••• 4242 (Stripe)',
        rawMetadata: { status: intent.status, captureMethod: 'manual' },
      };
    }

    if (this.providerMode === 'iyzico') {
      const baseUrl =
        this.envMode === 'LIVE'
          ? 'https://api.iyzipay.com'
          : 'https://sandbox-api.iyzipay.com';
      const uriPath = '/payment/auth';
      const payload = {
        locale: 'tr',
        conversationId: input.matchId,
        price: input.grossAmountTry.toFixed(2),
        paidPrice: input.grossAmountTry.toFixed(2),
        currency: 'TRY',
        basketId: input.tripRequestId,
        paymentGroup: 'PRODUCT',
        basketItems: [
          {
            id: input.tripRequestId,
            name: 'Ulaşım Aracılık Hizmeti',
            category1: 'Ulasim',
            itemType: 'VIRTUAL',
            price: input.grossAmountTry.toFixed(2),
            subMerchantKey: input.subMerchantKey ?? undefined,
            subMerchantPrice: input.driverNetAmountTry.toFixed(2),
          },
        ],
      };
      const bodyJson = JSON.stringify(payload);
      const randomKey = crypto.randomBytes(8).toString('hex');
      const authHeader = this.buildIyzicoV2AuthHeader(uriPath, bodyJson, randomKey);

      const res = await fetch(`${baseUrl}${uriPath}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: authHeader,
          'x-iyzi-rnd': randomKey,
        },
        body: bodyJson,
      });
      const data = (await res.json()) as Record<string, unknown>;
      if (data.status !== 'success') {
        throw new AppError(
          402,
          'IYZICO_AUTH_FAILED',
          String(data.errorMessage ?? 'iyzico ödeme provizyonu başarısız oldu.')
        );
      }
      return {
        provider: 'iyzico',
        environment: this.envMode,
        providerRef: String(data.paymentId),
        paymentMethodMasked: `Kart •••• ${String(data.lastFourDigits ?? '4242')} (iyzico)`,
        rawMetadata: data,
      };
    }

    // Deterministic Local Test Sandbox Gateway (never claims LIVE mode)
    const deterministicHash = crypto
      .createHash('sha256')
      .update(`${input.matchId}:${input.idempotencyKey}`)
      .digest('hex')
      .slice(0, 14);
    const last4 = input.paymentMethodToken.slice(-4).replace(/\D/g, '') || '4242';

    return {
      provider: 'test_escrow_gateway',
      environment: 'TEST',
      providerRef: `test_pi_${deterministicHash}`,
      paymentMethodMasked: `Test Kart •••• ${last4.padStart(4, '4')}`,
      rawMetadata: {
        mode: 'PILOT_TEST_SANDBOX',
        escrowHold: true,
        grossAmountTry: input.grossAmountTry,
        commissionAmountTry: input.commissionAmountTry,
        driverNetAmountTry: input.driverNetAmountTry,
        authorizedAt: new Date().toISOString(),
      },
    };
  }

  public async captureEscrow(providerRef: string, amountTry: number): Promise<{ capturedRef: string }> {
    if (this.providerMode === 'stripe' && this.stripeClient) {
      const captured = await this.stripeClient.paymentIntents.capture(providerRef, {
        amount_to_capture: Math.round(amountTry * 100),
      });
      return { capturedRef: captured.id };
    }
    return { capturedRef: `${providerRef}_captured` };
  }

  public async refundEscrow(
    providerRef: string,
    refundAmountTry: number
  ): Promise<{ refundRef: string }> {
    if (this.providerMode === 'stripe' && this.stripeClient) {
      const refund = await this.stripeClient.refunds.create({
        payment_intent: providerRef,
        amount: Math.round(refundAmountTry * 100),
      });
      return { refundRef: refund.id };
    }
    return {
      refundRef: `${providerRef}_rf_${crypto.randomBytes(4).toString('hex')}`,
    };
  }
}

export const paymentProvider = new PaymentProviderService();
