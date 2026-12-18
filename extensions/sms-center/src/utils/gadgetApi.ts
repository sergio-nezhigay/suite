import { Client } from '@gadget-client/admin-action-block';

// Replaced by the Shopify CLI bundler at build time
declare const process: { env: { NODE_ENV?: string } };

const isProduction = process.env.NODE_ENV === 'production';

const getIdToken = async () => {
  const idToken = await shopify.auth.idToken();
  if (!idToken) throw new Error('No Shopify ID token: cannot reach the Gadget API');
  return idToken;
};

// Signs every request with the admin user's Shopify ID token, so Gadget runs it as
// `shopify-app-users`; anonymous (`unauthenticated`) requests have no access to smsTemplates.
// Same scheme as Gadget's own App Bridge provider.
export const gadgetApi = new Client({
  authenticationMode: {
    custom: {
      async processFetch(_input, init) {
        const headers = new Headers(init.headers);
        headers.set('Authorization', `ShopifySessionToken ${await getIdToken()}`);
        init.headers = Object.fromEntries(headers.entries());
      },
      async processTransactionConnectionParams(params) {
        params.auth.shopifySessionToken = await getIdToken();
      },
    },
  },
  environment: isProduction ? 'production' : 'development',
});
