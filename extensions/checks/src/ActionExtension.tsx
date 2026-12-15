/** @jsxImportSource preact */
import '@shopify/ui-extensions/preact';
import { render } from 'preact';
import { useEffect, useMemo, useState } from 'preact/hooks';
import { makeGraphQLQuery } from '../../shared/makeGraphQLQuery';
import { updateOrdersTags } from '../../shared/shopifyOperations';

// Target: admin.order-index.selection-action.render (see ./shopify.extension.toml)
export default async () => {
  render(<App />, document.body);
};

// Only items we ship ourselves go on the fiscal check (SKU like '2043^ЩУ')
const OUR_CODE = 'ЩУ';

interface LineItem {
  id: string;
  title: string;
  currentQuantity: number;
  sku?: string | null;
  variant?: {
    title: string;
    sku?: string;
  };
  originalUnitPriceSet: { shopMoney: { amount: string } };
  discountedUnitPriceSet: { shopMoney: { amount: string } };
}

interface Order {
  id: string;
  name: string;
  customer?: { displayName: string };
  lineItems: { nodes: LineItem[] };
  fulfillments: Array<{
    trackingInfo: Array<{ number?: string }>;
    fulfillmentLineItems: { nodes: Array<{ lineItem: { id: string } }> };
  }>;
  metafields: {
    nodes: Array<{ namespace: string; key: string; value: string }>;
  };
}

// Order split into what goes on the check and what stays out
interface PreparedOrder {
  order: Order;
  checkItems: LineItem[];
  otherItems: LineItem[];
  trackingNumber: string | null;
  skipReason: string | null;
  total: number;
}

interface ReceiptResult {
  orderId: string;
  orderName?: string;
  success?: boolean;
  receiptId?: string;
  fiscalCode?: string;
  ettnNumber?: string;
  error?: string;
  details?: string;
}

const supplierCode = (sku?: string) => {
  const parts = (sku || '').split('^');
  return parts.length > 1 ? parts[parts.length - 1].trim().toUpperCase() : '';
};

// SKU saved on the order line; the variant may be deleted or changed since the sale
const itemSku = (item: LineItem) => item.sku || item.variant?.sku;

const formatPrice = (amount: string) => Math.round(parseFloat(amount)).toString();

// Same price as sent when issuing, so preview names match the check
const linePrice = (item: LineItem) =>
  formatPrice(
    item.discountedUnitPriceSet.shopMoney.amount ||
      item.originalUnitPriceSet.shopMoney.amount
  );

const truncate = (name: string, maxLength = 40) =>
  name.length > maxLength ? name.substring(0, maxLength) + '…' : name;

// Ukrainian plural: plural(2, 'чек', 'чеки', 'чеків') -> 'чеки'
const plural = (n: number, one: string, few: string, many: string) => {
  const mod10 = n % 10;
  const mod100 = n % 100;
  if (mod10 === 1 && mod100 !== 11) return one;
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return few;
  return many;
};

const getPaymentMethod = (metafields: Order['metafields']) => {
  const field = metafields?.nodes?.find(
    (f) => f.namespace === 'custom' && f.key === 'payment_method'
  );
  return (field?.value || 'Не вказано').split(' ')[0];
};

function prepareOrder(order: Order): PreparedOrder {
  const checkItems: LineItem[] = [];
  const otherItems: LineItem[] = [];
  for (const item of order.lineItems.nodes) {
    if (item.currentQuantity <= 0) continue;
    (supplierCode(itemSku(item)) === OUR_CODE ? checkItems : otherItems).push(item);
  }

  // ТТН of the parcel that holds our items, never another supplier's parcel
  const ourIds = new Set(checkItems.map((item) => item.id));
  const ourFulfillment = order.fulfillments.find(
    (f) =>
      f.trackingInfo?.[0]?.number &&
      f.fulfillmentLineItems.nodes.some((n) => ourIds.has(n.lineItem.id))
  );
  const trackingNumber = ourFulfillment?.trackingInfo[0].number || null;

  const skipReason =
    checkItems.length === 0
      ? `Немає товарів ${OUR_CODE}`
      : !trackingNumber
        ? `Немає ТТН на посилці ${OUR_CODE}`
        : null;

  const total = checkItems.reduce(
    (sum, item) => sum + Number(linePrice(item)) * item.currentQuantity,
    0
  );

  return { order, checkItems, otherItems, trackingNumber, skipReason, total };
}

const ORDERS_QUERY = `query GetOrders($ids: [ID!]!) {
  nodes(ids: $ids) {
    ... on Order {
      id
      name
      customer { displayName }
      lineItems(first: 30) {
        nodes {
          id
          title
          currentQuantity
          sku
          variant { title sku }
          originalUnitPriceSet { shopMoney { amount } }
          discountedUnitPriceSet { shopMoney { amount } }
        }
      }
      fulfillments(first: 10) {
        trackingInfo(first: 1) { number }
        fulfillmentLineItems(first: 30) { nodes { lineItem { id } } }
      }
      metafields(first: 10, namespace: "custom") {
        nodes { namespace key value }
      }
    }
  }
}`;

function App() {
  const { data } = shopify;
  const [prepared, setPrepared] = useState<PreparedOrder[]>([]);
  const [loading, setLoading] = useState(true);
  const [processing, setProcessing] = useState(false);
  const [receiptResults, setReceiptResults] = useState<ReceiptResult[]>([]);
  const [receiptNames, setReceiptNames] = useState<Record<string, string>>({});
  const [namesLoading, setNamesLoading] = useState(false);

  const selectedIds = data?.selected?.map(({ id }) => id) || [];

  useEffect(() => {
    (async function getOrdersInfo() {
      if (selectedIds.length === 0) {
        setLoading(false);
        return;
      }
      try {
        const res = await makeGraphQLQuery<{ nodes: (Order | null)[] }>(ORDERS_QUERY, {
          ids: selectedIds,
        });
        if (res.errors) console.error('GraphQL errors:', res.errors);
        const orders = (res.data?.nodes || []).filter((o): o is Order => !!o);
        setPrepared(orders.map(prepareOrder));
      } catch (error) {
        console.error('Error fetching orders:', error);
        setPrepared([]);
      } finally {
        setLoading(false);
      }
    })();
  }, [selectedIds.join(',')]);

  const toSend = useMemo(() => prepared.filter((p) => !p.skipReason), [prepared]);
  const sendTotal = toSend.reduce((sum, p) => sum + p.total, 0);

  // Check names per line item id, computed by the backend (only for items on the check)
  useEffect(() => {
    if (toSend.length === 0) return;
    setNamesLoading(true);
    fetch('/receiptNames', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        orders: toSend.map((p) => ({
          id: p.order.id,
          lineItems: p.checkItems.map((item) => ({
            id: item.id,
            title: item.title,
            price: linePrice(item),
          })),
        })),
      }),
    })
      .then((r) => (r.ok ? r.json() : { names: {} }))
      .then((d) => setReceiptNames(d.names || {}))
      .catch((error) => console.error('Error fetching receipt names:', error))
      .finally(() => setNamesLoading(false));
  }, [toSend]);

  const handleProcessChecks = async () => {
    setProcessing(true);
    setReceiptResults([]);
    try {
      const orderData = toSend.map((p) => ({
        orderId: p.order.id,
        orderName: p.order.name,
        trackingNumber: p.trackingNumber,
        customer: p.order.customer?.displayName,
        lineItems: p.checkItems.map((item) => ({
          title: item.title,
          quantity: item.currentQuantity,
          price: linePrice(item),
        })),
      }));

      const response = await fetch('/createCheckboxReceipts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ orders: orderData }),
      });
      if (!response.ok) {
        throw new Error(`HTTP ${response.status}: ${response.statusText}`);
      }

      const result = await response.json();
      const results = result.results as ReceiptResult[];
      setReceiptResults(results);

      const successfulOrderIds = results.filter((r) => r.success).map((r) => r.orderId);
      if (successfulOrderIds.length > 0) {
        await updateOrdersTags({ value: 'Завершені', orderIds: successfulOrderIds });
      }
    } catch (error) {
      console.error('Error creating receipts:', error);
      setReceiptResults([
        { orderId: 'error', error: error instanceof Error ? error.message : 'Невідома помилка' },
      ]);
    } finally {
      setProcessing(false);
    }
  };

  const done = receiptResults.length > 0;
  const successCount = receiptResults.filter((r) => r.success).length;

  const buttonLabel = loading
    ? 'Завантаження…'
    : processing
      ? 'Створюю чеки…'
      : done
        ? `Готово: ${successCount} з ${toSend.length}`
        : toSend.length === 0
          ? 'Немає чеків для створення'
          : namesLoading
            ? 'Готую назви…'
            : `Створити ${toSend.length} ${plural(toSend.length, 'чек', 'чеки', 'чеків')} · ${sendTotal} ₴`;

  const lineItemColumns = '40% 35% 10% 15%';

  return (
    <s-admin-action
      heading={`Чеки для ${selectedIds.length} ${plural(selectedIds.length, 'замовлення', 'замовлення', 'замовлень')}`}
      loading={loading}
    >
      <s-button
        slot='primary-action'
        variant='primary'
        onClick={handleProcessChecks}
        disabled={loading || processing || namesLoading || done || toSend.length === 0}
      >
        {buttonLabel}
      </s-button>
      <s-button slot='secondary-actions' onClick={() => shopify.close()}>
        Закрити
      </s-button>

      <s-stack direction='block' gap='base'>
        {!loading && prepared.length === 0 && <s-text>Замовлення не знайдено</s-text>}

        {prepared.map((p, index) => (
          <s-stack key={p.order.id} direction='block' gap='small'>
            <s-stack direction='inline' gap='small' alignItems='center'>
              <s-heading>{p.order.name}</s-heading>
              <s-text>{p.order.customer?.displayName || 'Гість'}</s-text>
              <s-badge>{getPaymentMethod(p.order.metafields)}</s-badge>
              {p.trackingNumber && <s-text color='subdued'>ТТН {p.trackingNumber}</s-text>}
            </s-stack>

            {p.skipReason && (
              <s-banner tone={p.checkItems.length === 0 ? 'info' : 'warning'}>
                ⓘ {p.skipReason} — чек не створюється
              </s-banner>
            )}

            {p.checkItems.length > 0 && (
              <s-stack direction='block' gap='small-200'>
                <s-grid gridTemplateColumns={lineItemColumns}>
                  <s-text color='subdued'>Товар</s-text>
                  <s-text color='subdued'>У чеку</s-text>
                  <s-text color='subdued'>К-сть</s-text>
                  <s-text color='subdued'>Ціна</s-text>
                </s-grid>
                {p.checkItems.map((item) => {
                  const original = formatPrice(item.originalUnitPriceSet.shopMoney.amount);
                  const price = linePrice(item);
                  return (
                    <s-grid key={item.id} gridTemplateColumns={lineItemColumns} alignItems='start'>
                      <s-text>{truncate(item.title)}</s-text>
                      <s-text>{receiptNames[item.id] || '…'}</s-text>
                      <s-text>{item.currentQuantity}</s-text>
                      <s-text>{original !== price ? `було ${original} → ${price}` : price}</s-text>
                    </s-grid>
                  );
                })}
                <s-text type='strong'>Сума чека: {p.total} ₴</s-text>
              </s-stack>
            )}

            {p.otherItems.length > 0 && (
              <s-text color='subdued'>
                Не в чеку (інший постачальник):{' '}
                {p.otherItems
                  .map((item) => `${truncate(item.title, 30)} (${supplierCode(itemSku(item)) || '—'})`)
                  .join(' · ')}
              </s-text>
            )}

            {index < prepared.length - 1 && <s-divider />}
          </s-stack>
        ))}

        {done && (
          <s-section heading='Результат'>
            <s-stack direction='block' gap='base'>
              {receiptResults.map((result) => (
                <s-grid key={result.orderId} gridTemplateColumns='30% 70%' alignItems='start'>
                  <s-text type='strong'>{result.orderName || result.orderId}</s-text>
                  {result.success ? (
                    <s-stack direction='block' gap='small-200'>
                      <s-text type='strong'>✓ Чек створено</s-text>
                      {result.fiscalCode && <s-text>Фіскальний код: {result.fiscalCode}</s-text>}
                      {result.ettnNumber && <s-text>ТТН: {result.ettnNumber}</s-text>}
                    </s-stack>
                  ) : (
                    <s-stack direction='block' gap='small-200'>
                      <s-banner tone='warning'>✗ {result.error}</s-banner>
                      {result.details && <s-text color='subdued'>{result.details}</s-text>}
                    </s-stack>
                  )}
                </s-grid>
              ))}
            </s-stack>
          </s-section>
        )}
      </s-stack>
    </s-admin-action>
  );
}
