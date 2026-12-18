/** @jsxImportSource preact */
import '@shopify/ui-extensions/preact';
import { useEffect, useState } from 'preact/hooks';

// Shopify keeps every site order "payment pending" (status lives in our tags), so its own page tells
// COD buyers it is waiting for their payment. This box says what actually happens with the payment.
// The worker decides which note fits (it reads tags and the staff's custom.payment_method), so the
// answer can change over time: it is asked on every visit and never saved.
const TIMEOUT_MS = 5000;
// Cloudflare worker informatica-automations (repo ../automations-wrangler, src/routes/easybuy-cod-check),
// not Gadget: each Gadget wake costs ~1.5 min of the Hobby plan's CPU.
const CHECK_URL = 'https://informatica-automations.informatica5305.workers.dev/easybuy-cod-check';

type NoticeKind = 'easybuy' | 'cod' | 'cod_pickup' | 'prepay' | 'cancelled';
type Tone = 'success' | 'info' | 'warning';

// Locale key prefix and banner tone of each note
const NOTICES: Record<NoticeKind, { key: string; tone: Tone }> = {
  easybuy: { key: 'easybuy', tone: 'success' },
  cod: { key: 'cod', tone: 'info' },
  cod_pickup: { key: 'cod_pickup', tone: 'info' },
  prepay: { key: 'prepay', tone: 'info' },
  cancelled: { key: 'cancelled', tone: 'warning' },
};

function isNoticeKind(value: unknown): value is NoticeKind {
  return typeof value === 'string' && value in NOTICES;
}

async function askWorker(orderId: string, getToken: () => Promise<string>): Promise<NoticeKind | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const token = await getToken();
    const res = await fetch(CHECK_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ orderId }),
      signal: controller.signal,
    });
    if (!res.ok) return null;
    const data = await res.json();
    return isNoticeKind(data?.kind) ? data.kind : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export interface BoxInput {
  orderId: string | undefined;
  getToken: () => Promise<string>;
  translate: (key: string) => string;
}

// Any error, timeout or "nothing to say" → no box
export function PaymentNoticeBox({ orderId, getToken, translate }: BoxInput) {
  const [kind, setKind] = useState<NoticeKind | null>(null);

  useEffect(() => {
    if (!orderId) return;
    let cancelled = false;
    askWorker(orderId, getToken).then((answer) => {
      if (!cancelled) setKind(answer);
    });
    return () => {
      cancelled = true;
    };
  }, [orderId]);

  if (!kind) return null;
  const { key, tone } = NOTICES[kind];

  return (
    <s-banner heading={translate(`${key}.heading`)} tone={tone}>
      <s-paragraph>{translate(`${key}.body`)}</s-paragraph>
    </s-banner>
  );
}
