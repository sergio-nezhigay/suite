/** @jsxImportSource preact */
import '@shopify/ui-extensions/preact';
import { render } from 'preact';
import { PaymentNoticeBox } from './PaymentNoticeBox';

// Target: purchase.thank-you.block.render (the page right after checkout)
export default async () => {
  render(<App />, document.body);
};

function App() {
  // Reading .value inside render subscribes the component to this signal
  const orderId = shopify.orderConfirmation.value?.order?.id;

  return (
    <PaymentNoticeBox
      orderId={orderId}
      getToken={() => shopify.sessionToken.get()}
      translate={(key) => shopify.i18n.translate(key)}
    />
  );
}
