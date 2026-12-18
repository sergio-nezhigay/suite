/** @jsxImportSource preact */
import '@shopify/ui-extensions/preact';
import { render } from 'preact';
import { PaymentNoticeBox } from './PaymentNoticeBox';

// Target: customer-account.order-status.block.render (the order page opened later from the email)
export default async () => {
  render(<App />, document.body);
};

function App() {
  const orderId = shopify.order.value?.id;

  return (
    <PaymentNoticeBox
      orderId={orderId}
      getToken={() => shopify.sessionToken.get()}
      translate={(key) => shopify.i18n.translate(key)}
    />
  );
}
