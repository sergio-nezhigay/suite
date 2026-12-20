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

// Order with the items the manager left ticked for the check
interface PreparedOrder {
  order: Order;
  items: LineItem[];
  checkItems: LineItem[];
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

function prepareOrder(order: Order, excluded: Set<string>): PreparedOrder {
  const items = order.lineItems.nodes.filter((item) => item.currentQuantity > 0);
  const checkItems = items.filter((item) => !excluded.has(item.id));

  // ТТН of the parcel that holds a ticked item, never a parcel with only unticked ones
  const tickedIds = new Set(checkItems.map((item) => item.id));
  const fulfillment = order.fulfillments.find(
    (f) =>
      f.trackingInfo?.[0]?.number &&
      f.fulfillmentLineItems.nodes.some((n) => tickedIds.has(n.lineItem.id))
  );
  const trackingNumber = fulfillment?.trackingInfo[0].number || null;

  const skipReason =
    items.length === 0
      ? 'Немає товарів'
      : checkItems.length === 0
        ? 'Усі товари зняті'
        : !trackingNumber
          ? 'Немає ТТН'
          : null;

  const total = checkItems.reduce(
    (sum, item) => sum + Number(linePrice(item)) * item.currentQuantity,
    0
  );

  return { order, items, checkItems, trackingNumber, skipReason, total };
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
  const [orders, setOrders] = useState<Order[]>([]);
  // Line item ids the manager unticked; everything else goes on the check
  const [excluded, setExcluded] = useState<Set<string>>(new Set());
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
        setOrders((res.data?.nodes || []).filter((o): o is Order => !!o));
      } catch (error) {
        console.error('Error fetching orders:', error);
        setOrders([]);
      } finally {
        setLoading(false);
      }
    })();
  }, [selectedIds.join(',')]);

  const prepared = useMemo(
    () => orders.map((order) => prepareOrder(order, excluded)),
    [orders, excluded]
  );
  const toSend = prepared.filter((p) => !p.skipReason);
  const sendTotal = toSend.reduce((sum, p) => sum + p.total, 0);

  const toggleItem = (id: string) =>
    setExcluded((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  // Check names per line item id, computed by the backend for the ticked items only:
  // names avoid repeats within a check, so they depend on what else is on it
  useEffect(() => {
    const withItems = prepared.filter((p) => p.checkItems.length > 0);
    if (withItems.length === 0) {
      setNamesLoading(false);
      return;
    }
    // Quick ticking starts several requests: only the latest may update the preview
    let stale = false;
    setNamesLoading(true);
    fetch('/receiptNames', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        orders: withItems.map((p) => ({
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
      .then((d) => {
        if (!stale) setReceiptNames(d.names || {});
      })
      .catch((error) => console.error('Error fetching receipt names:', error))
      .finally(() => {
        if (!stale) setNamesLoading(false);
      });
    return () => {
      stale = true;
    };
  }, [prepared]);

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

            {p.items.length > 0 && (
              <s-stack direction='block' gap='small-200'>
                <s-grid gridTemplateColumns={lineItemColumns}>
                  <s-text color='subdued'>Товар</s-text>
                  <s-text color='subdued'>У чеку</s-text>
                  <s-text color='subdued'>К-сть</s-text>
                  <s-text color='subdued'>Ціна</s-text>
                </s-grid>
                {p.items.map((item) => {
                  const ticked = !excluded.has(item.id);
                  const tone = ticked ? undefined : 'subdued';
                  const code = supplierCode(itemSku(item));
                  const name = `${truncate(item.title)}${code ? ` · ${code}` : ''}`;
                  const original = formatPrice(item.originalUnitPriceSet.shopMoney.amount);
                  const price = linePrice(item);
                  return (
                    <s-grid key={item.id} gridTemplateColumns={lineItemColumns} alignItems='start'>
                      {/* One-product orders: no tick box, skip by not selecting the order */}
                      {p.items.length > 1 ? (
                        <s-checkbox
                          label={name}
                          checked={ticked}
                          disabled={processing || done}
                          onChange={() => toggleItem(item.id)}
                        />
                      ) : (
                        <s-text>{name}</s-text>
                      )}
                      <s-text color={tone}>{ticked ? receiptNames[item.id] || '…' : '—'}</s-text>
                      <s-text color={tone}>{item.currentQuantity}</s-text>
                      <s-text color={tone}>
                        {original !== price ? `було ${original} → ${price}` : price}
                      </s-text>
                    </s-grid>
                  );
                })}
                {p.checkItems.length > 0 && <s-text type='strong'>Сума чека: {p.total} ₴</s-text>}
              </s-stack>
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
