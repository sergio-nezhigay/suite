/** @jsxImportSource preact */
import '@shopify/ui-extensions/preact';
import { render } from 'preact';
import { useEffect, useState } from 'preact/hooks';

import { getOrderInfo, addOrderNote } from '../../shared/shopifyOperations';

import { replacePlaceholders } from './utils/replacePlaceholders';
import { sendSmsMessage } from './utils/sendSmsMessage';
import { fetchSmsTemplates } from './utils/fetchSmsTemplates';
import validateAndFormatPhoneNumber from './utils/validateAndFormatPhoneNumber';

// Target: admin.order-details.block.render (see ./shopify.extension.toml)
export default async () => {
  render(<App />, document.body);
};

// Order source is encoded in the order name: R- Rozetka, P- Prom, otherwise the site
function getStoreLink(orderNumber: string) {
  if (orderNumber.startsWith('R-')) return 'https://rozetka.com.ua/seller/interra/';
  if (orderNumber.startsWith('P-')) return 'https://informatica.prom.ua/';
  return 'informatica.com.ua';
}

function getStoreName(orderNumber: string) {
  if (orderNumber.startsWith('R-')) return 'Interra на Rozetka';
  if (orderNumber.startsWith('P-')) return 'informatica.prom.ua';
  return 'informatica.com.ua';
}

// Opens the customer's Viber chat with the text typed in the box; the manager presses Enter.
// The admin refuses viber:// links ("Unknown URL scheme"), so this goes through the
// automations worker's /viber page, which hands off to viber://chat?number=...&draft=...
// Phone and text sit in the #hash, which is never sent to the server.
// phone is 380XXXXXXXXX from validateAndFormatPhoneNumber
const VIBER_HANDOFF_URL = 'https://informatica-automations.informatica5305.workers.dev/viber';
function viberUrl(phone: string, text: string) {
  return `${VIBER_HANDOFF_URL}#n=${phone}&t=${encodeURIComponent(text)}`;
}

// 380957915697 -> +380 95 791 56 97
function formatPhone(phone: string) {
  const m = phone.match(/^380(\d{2})(\d{3})(\d{2})(\d{2})$/);
  return m ? `+380 ${m[1]} ${m[2]} ${m[3]} ${m[4]}` : phone;
}

function App() {
  const { data } = shopify;
  const [status, setStatus] = useState('Loading...');
  const [smsTemplates, setSmsTemplates] = useState<any[]>([]);
  const [loading, setLoading] = useState(false);
  const [sentText, setSentText] = useState('');
  const [customerPhone, setCustomerPhone] = useState<string>('');
  const [orderDetails, setOrderDetails] = useState<any>(null);
  const [pendingId, setPendingId] = useState<string | null>(null);
  const orderId = data?.selected[0]?.id;

  useEffect(() => {
    const loadSmsTemplates = async () => {
      try {
        const orderInfo = await getOrderInfo(orderId);
        const orderDetails = orderInfo?.orderDetails;
        const results = await fetchSmsTemplates();
        const orderNumber = orderDetails?.orderNumber || '';
        const placeholders = {
          // "520.0" -> "520"; "520.50" stays as is
          orderTotal: String(orderDetails?.total || '').replace(/\.0+$/, ''),
          orderNumber,
          storeLink: getStoreLink(orderNumber),
          storeName: getStoreName(orderNumber),
        };
        const resultsProcessed = results.map((res) => ({
          ...res,
          smsTextReplaced: replacePlaceholders(res.smsText, placeholders),
          // Ukrainian Viber text; falls back to the Latin SMS text when empty
          viberTextReplaced: replacePlaceholders(res.viberText || res.smsText, placeholders),
        }));
        setSmsTemplates(resultsProcessed);
        setOrderDetails(orderDetails);

        if (!orderDetails?.shippingPhone) {
          setStatus('Phone not found');
        } else {
          const raw = orderDetails.shippingPhone;
          let phone = raw;
          try {
            phone = validateAndFormatPhoneNumber(raw);
          } catch {
            // keep raw; sending will show the validation error
          }
          setCustomerPhone(phone);
          setStatus('Ready to send SMS');
        }
      } catch (err: any) {
        setStatus(`Error in fetch: ${err.message || err.toString()}`);
      }
    };
    loadSmsTemplates();
  }, [orderId]);

  const handleSendSms = async (smsText: string) => {
    setPendingId(null);
    setLoading(true);
    setStatus('Sending SMS...');
    try {
      const orderName = orderDetails?.orderNumber;
      const response = await sendSmsMessage(customerPhone, smsText, orderName);
      console.log('🚀 ~ response:', JSON.stringify(response));
      if (response.status === 'error') {
        throw new Error(response.error);
      }

      const note = `Success: SMS sent "${smsText}"`;
      await addOrderNote({ orderId, note });
      setSentText(smsText);
      setStatus('Success: ✔ SMS надіслано');
    } catch (error) {
      const note = `Error sending sms: ${(error as Error).message}`;
      await addOrderNote({ orderId, note });
      setStatus(note);
    } finally {
      setLoading(false);
    }
  };

  const generateContextMessage = () => {
    if (!orderDetails) return '';

    const productName = orderDetails.lineItems?.[0]?.title || '';
    const orderNumber = orderDetails.orderNumber || '';

    return `Доброго дня! Це магазин ${getStoreName(orderNumber)} щодо вашого замовлення ${`${orderNumber} `}на товар "${productName}"`;
  };

  const canSendSms = !loading && status === 'Ready to send SMS';
  const greeting = generateContextMessage();

  // The block writes `Success: SMS sent "<text>"` into the order note, so the note holds the last SMS only
  const isLastSent = (text: string) =>
    sentText === text ||
    (!sentText && (orderDetails?.note || '').startsWith(`Success: SMS sent "${text}"`));

  return (
    <s-admin-block>
      <s-stack gap='base'>
        {customerPhone ? (
          <s-grid gridTemplateColumns='1fr auto' alignItems='center' gap='base'>
            <s-stack gap='small-200'>
              <s-text type='strong'>{formatPhone(customerPhone)}</s-text>
              {orderDetails && (
                <s-text color='subdued'>
                  Замовлення {orderDetails.orderNumber} · {Number(orderDetails.total)} ₴
                </s-text>
              )}
            </s-stack>
            <s-button href={viberUrl(customerPhone, greeting)} target='_blank'>
              Viber: привітання
            </s-button>
          </s-grid>
        ) : (
          <s-text>Телефон клієнта не знайдено</s-text>
        )}

        {customerPhone && greeting && (
          <s-paragraph color='subdued' lineClamp={2}>
            «{greeting}»
          </s-paragraph>
        )}

        {smsTemplates.length > 0 && (
          <s-stack gap='small-200'>
            <s-text type='strong'>Шаблони</s-text>
            {smsTemplates.map((template) => (
              <s-stack key={template.id} gap='small-200'>
                <s-divider />
                <s-grid gridTemplateColumns='1fr auto' alignItems='center' gap='base' paddingBlock='small-200'>
                  <s-stack gap='small-400'>
                    <s-stack direction='inline' gap='small-200' alignItems='center'>
                      <s-text type='strong'>{template.title}</s-text>
                      {isLastSent(template.smsTextReplaced) && (
                        <s-badge tone='info' icon='check-circle'>
                          Останнє надіслане SMS
                        </s-badge>
                      )}
                    </s-stack>
                    <s-paragraph color='subdued' lineClamp={2}>
                      {template.smsTextReplaced}
                    </s-paragraph>
                  </s-stack>
                  {customerPhone && (
                    <s-stack direction='inline' gap='small-200'>
                      <s-button
                        onClick={() => setPendingId(template.id)}
                        disabled={!canSendSms}
                      >
                        SMS
                      </s-button>
                      <s-button
                        variant='primary'
                        href={viberUrl(customerPhone, template.viberTextReplaced)}
                        target='_blank'
                      >
                        Viber
                      </s-button>
                    </s-stack>
                  )}
                </s-grid>

                {pendingId === template.id && (
                  <s-box background='subdued' padding='base' borderRadius='base'>
                    <s-stack gap='small-200'>
                      <s-text type='strong'>
                        Надіслати SMS «{template.title}» на {formatPhone(customerPhone)}?
                      </s-text>
                      <s-paragraph>{template.smsTextReplaced}</s-paragraph>
                      <s-stack direction='inline' gap='small-200'>
                        <s-button
                          variant='primary'
                          onClick={() => handleSendSms(template.smsTextReplaced)}
                          disabled={!canSendSms}
                        >
                          Надіслати
                        </s-button>
                        <s-button onClick={() => setPendingId(null)}>Скасувати</s-button>
                      </s-stack>
                    </s-stack>
                  </s-box>
                )}
              </s-stack>
            ))}
          </s-stack>
        )}

        <s-stack direction='inline' gap='small-200' alignItems='center'>
          {loading && <s-spinner />}
          <s-badge
            tone={
              status.startsWith('Success')
                ? 'info'
                : status.startsWith('Error')
                ? 'critical'
                : undefined
            }
          >
            {status.slice(0, 90)}
          </s-badge>
        </s-stack>
      </s-stack>
    </s-admin-block>
  );
}
