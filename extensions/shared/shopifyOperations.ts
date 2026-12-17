import { fetchWithTimeout, makeGraphQLQuery } from './makeGraphQLQuery';

export async function getOrdersTags(orderIds: string[]): Promise<string[]> {
  const orderTagPromises = orderIds.map((id) => {
    const query = `#graphql
      query Order($id: ID!) {
        order(id: $id) {
          tags
        }
      }`;
    return makeGraphQLQuery<{ order: { tags: string[] } }>(query, { id });
  });

  const tagQueryResults = await Promise.all(orderTagPromises);
  const tags: string[] = [];
  tagQueryResults.forEach(({ data }) => {
    if (data?.order?.tags) {
      tags.push(...data.order.tags);
    }
  });

  return tags;
}

export type NovaPoshtaWarehouse = {
  cityDescription?: string;
  cityRef?: string;
  warehouseDescription?: string;
  warehouseRef?: string;
  settlementAreaDescription?: string;
  matchProbability?: number;
} | null;

export type OrderDetails = {
  id: string;
  tags: string[];
  orderNumber: string;
  total: string;
  customerId: string;
  firstName: string;
  lastName: string;
  clientIp: string;
  email: string | null;
  shippingPhone: string | null;
  city: string | null;
  address: string | null;
  zip: string | null;
  paymentMethod: string | null;
  note: string | null;
  lineItems?: {
    title: string;
    unfulfilledQuantity: number;
    variant: {
      sku: string;
    } | null;
    discountedUnitPriceSet: {
      shopMoney: {
        amount: string;
      };
    };
  }[];
} | null;

export type OrderInfo =
  | {
      orderDetails: OrderDetails;
      novaposhtaRecepientWarehouse: NovaPoshtaWarehouse;
      novaposhtaDeclaration: {
        number: string | null;
        ref: string | null;
      };
    }
  | null
  | undefined;

export async function getOrderInfo(orderId: string): Promise<OrderInfo> {
  const query = `#graphql
    query Order($id: ID!) {
      order(id: $id) {
        name
        note
        phone
        email
        clientIp
        currentSubtotalPriceSet {
            shopMoney {
                amount
            }
        }
        tags
        customer {
            id
        }
        shippingAddress {
          firstName
          lastName
          phone
          address1
          city
          zip
        }
        paymentMethod: metafield(namespace: \"custom\", key: \"payment_method\") {
            value
        }
        novaposhtaRecepientWarehouse: metafield(namespace: \"nova_poshta\", key: \"recepient_warehouse\") {
            value
        }
        novaposhtaDeclarationNumber: metafield(namespace: \"nova_poshta\", key: \"declaration_number\") {
            value
        }
        novaposhtaDeclarationRef: metafield(namespace: \"nova_poshta\", key: \"declaration_ref\") {
            value
        }
            lineItems(first: 10) {
              nodes {
                title
                unfulfilledQuantity
                variant {
                  sku
                }
                product {
                  id
                }
                discountedUnitPriceSet {
                  shopMoney {
                    amount
                  }
                }
              }
            }
      }
    }`;
  const { data } = await makeGraphQLQuery<{
    order: {
      tags: string[];
      name: string;
      note: string | null;
      clientIp: string;
      phone: string | null;
      email: string | null;
      currentSubtotalPriceSet: {
        shopMoney: { amount: string };
      };
      customer: { id: string };
      shippingAddress: {
        firstName: string;
        lastName: string;
        phone: string;
        address1: string;
        city: string;
        zip: string;
      };
      paymentMethod: { value: string };
      novaposhtaRecepientWarehouse: { value: string };
      novaposhtaDeclarationNumber: { value: string };
      novaposhtaDeclarationRef: { value: string };
      lineItems: {
        nodes: {
          title: string;
          unfulfilledQuantity: number;
          variant: {
            sku: string;
          } | null;
          product: {
            id: string;
          };
          discountedUnitPriceSet: {
            shopMoney: {
              amount: string;
            };
          };
        }[];
      };
    };
  }>(query, { id: orderId });

  if (data?.order) {
    const {
      tags,
      name,
      note,
      email,
      phone,
      currentSubtotalPriceSet,
      customer,
      clientIp,
      shippingAddress,
      paymentMethod,
      novaposhtaRecepientWarehouse,
      novaposhtaDeclarationNumber,
      novaposhtaDeclarationRef,
      lineItems,
    } = data?.order;

    for (const item of lineItems.nodes) {
      if (!item.variant && item.product?.id) {
        const variantDetails = await fetchVariantDetails(item.product.id);
        if (variantDetails) {
          item.variant = variantDetails;
        }
      }
    }

    const zip =
      shippingAddress?.zip !== '12345' ? `${shippingAddress?.zip}` : '';
    try {
      const orderDetails = {
        id: orderId,
        tags,
        orderNumber: name,
        total: currentSubtotalPriceSet.shopMoney.amount,
        customerId: customer?.id,
        firstName: shippingAddress?.firstName,
        lastName: shippingAddress?.lastName,
        shippingPhone: phone || shippingAddress?.phone || null,
        email: email || null,
        clientIp,
        city: shippingAddress?.city,
        address: shippingAddress?.address1,
        zip,
        paymentMethod: paymentMethod?.value,
        note: note || null,
        lineItems: lineItems?.nodes || [],
      };
      return {
        orderDetails,
        novaposhtaRecepientWarehouse: JSON.parse(
          novaposhtaRecepientWarehouse?.value || '{}'
        ),
        novaposhtaDeclaration: {
          number: novaposhtaDeclarationNumber?.value || null,
          ref: novaposhtaDeclarationRef?.value || null,
        },
      };
    } catch (error) {
      throw new Error(`Parsing error: ${error}`);
    }
  }
  throw new Error(`Order ${orderId} not found`);
}

export async function updateOrdersTags({
  value,
  orderIds,
}: {
  value: string;
  orderIds: string[];
}): Promise<string[]> {
  if (value === 'Перевірити оплату') {
    const orderPromises = orderIds.map(async (id) => {
      const query = `#graphql
        query Order($id: ID!) {
          order(id: $id) {
            paymentMethod: metafield(namespace: "custom", key: "payment_method") {
              value
            }
          }
        }`;
      return makeGraphQLQuery<{ order: { paymentMethod: { value: string } } }>(
        query,
        { id }
      );
    });

    const orderResults = await Promise.all(orderPromises);
    for (const res of orderResults) {
      const paymentMethod = res.data?.order?.paymentMethod?.value;
      if (paymentMethod !== 'Передплата безготівка') {
        throw new Error(
          `Status "Перевірити оплату" is only allowed for "Передплата безготівка" payment method. Current: "${
            paymentMethod || 'None'
          }"`
        );
      }
    }
  }

  const currentTags = await getOrdersTags(orderIds);

  if (currentTags.length > 0) {
    const removeTagsPromises = orderIds.map((id) => {
      const removeTagsMutation = `#graphql
          mutation RemoveTags($id: ID!, $tags: [String!]!) {
            tagsRemove(id: $id, tags: $tags) {
              userErrors {
                field
                message
              }
            }
          }`;
      return makeGraphQLQuery(removeTagsMutation, {
        id,
        tags: currentTags,
      });
    });

    try {
      await Promise.all(removeTagsPromises);
    } catch (error) {
      console.error('Error removing tags:', error);
    }
  }

  const addTagsPromises = orderIds.map((id) => {
    const addTagsMutation = `#graphql
        mutation AddTags($id: ID!, $tags: [String!]!) {
          tagsAdd(id: $id, tags: $tags) {
            userErrors {
              field
              message
            }
            node {
              id
            }
          }
        }`;
    return makeGraphQLQuery(addTagsMutation, {
      id,
      tags: [value],
    });
  });

  try {
    await Promise.all(addTagsPromises);
  } catch (error) {
    console.error('Error adding tags:', error);
  }

  return [value];
}

const TAG_BATCH_SIZE = 25;
const CHECK_PAYMENT_TAG = 'Перевірити оплату';

// Replaces the tags and writes the note of many orders in one request per batch
// (aliased orderUpdate mutations), instead of ~5 sequential calls per order.
// Returns the ids of orders that failed; the caller decides what to do with them.
export async function tagAndNoteOrders(
  items: { orderId: string; tag: string; note: string }[]
): Promise<string[]> {
  const ipSuffix = await makeIPMessage();
  const failed: string[] = [];

  for (let start = 0; start < items.length; start += TAG_BATCH_SIZE) {
    const batch = items.slice(start, start + TAG_BATCH_SIZE);
    const toWrite = batch.filter(({ tag }) => tag !== CHECK_PAYMENT_TAG);
    const guarded = batch.filter(({ tag }) => tag === CHECK_PAYMENT_TAG);

    if (guarded.length > 0) {
      const checkQuery = `#graphql
        query CheckPayment(${guarded.map((_, i) => `$id${i}: ID!`).join(', ')}) {
          ${guarded
            .map(
              (_, i) =>
                `o${i}: order(id: $id${i}) { paymentMethod: metafield(namespace: "custom", key: "payment_method") { value } }`
            )
            .join('\n')}
        }`;
      const variables = Object.fromEntries(
        guarded.map(({ orderId }, i) => [`id${i}`, orderId])
      );
      const { data } = await makeGraphQLQuery<
        Record<string, { paymentMethod: { value: string } | null } | null>
      >(checkQuery, variables);
      guarded.forEach((item, i) => {
        if (data?.[`o${i}`]?.paymentMethod?.value === 'Передплата безготівка') {
          toWrite.push(item);
        } else {
          console.error(
            `Status "${CHECK_PAYMENT_TAG}" is only allowed for "Передплата безготівка": ${item.orderId}`
          );
          failed.push(item.orderId);
        }
      });
    }

    if (toWrite.length === 0) continue;

    const mutation = `#graphql
      mutation TagAndNote(${toWrite.map((_, i) => `$in${i}: OrderInput!`).join(', ')}) {
        ${toWrite
          .map(
            (_, i) =>
              `o${i}: orderUpdate(input: $in${i}) { order { id } userErrors { field message } }`
          )
          .join('\n')}
      }`;
    const variables = Object.fromEntries(
      toWrite.map(({ orderId, tag, note }, i) => [
        `in${i}`,
        { id: orderId, tags: [tag], note: note + ipSuffix },
      ])
    );

    try {
      const { data, errors } = await makeGraphQLQuery<
        Record<string, { userErrors: { message: string }[] } | null>
      >(mutation, variables);
      if (errors) throw new Error(errors.map((e) => e.message).join(', '));
      toWrite.forEach(({ orderId }, i) => {
        const userErrors = data?.[`o${i}`]?.userErrors;
        if (!data?.[`o${i}`] || userErrors?.length) {
          console.error(`Failed to tag order ${orderId}:`, userErrors);
          failed.push(orderId);
        }
      });
    } catch (error) {
      console.error('Failed to tag batch:', error);
      failed.push(...toWrite.map(({ orderId }) => orderId));
    }
  }

  return failed;
}

export async function getCustomerPhone(customerId: string) {
  const query = `#graphql
  query GetCustomerPhone($customerId: ID!) {
    customer(id: $customerId) {
        phone
  }
  }`;
  const { data, errors } = await makeGraphQLQuery<{
    customer: { phone: string };
  }>(query, { customerId });

  if (errors) {
    const errorMessages = errors.map((e) => e.message).join(', ');
    throw new Error(`Failed to fetch order details: ${errorMessages}`);
  }
  const phone = data?.customer?.phone;
  return phone ? phone.slice(-12) : '';
}

export async function addOrderNote({
  orderId,
  note,
}: {
  orderId: string;
  note: string;
}) {
  if (!orderId) {
    throw new Error(`Order ID is required but was not provided`);
  }
  const updatedNote = note + (await makeIPMessage());
  const mutation = `#graphql
        mutation updateOrderNote($input: OrderInput!) {
            orderUpdate(input: $input) {
                order {
                    id
                    note
                }
                userErrors {
                    field
                    message
                }
            }
        }
      `;

  const { data, errors } = await makeGraphQLQuery<{
    orderUpdate: {
      order: { id: string; note: string };
      userErrors: { field: string; message: string }[];
    };
  }>(mutation, {
    input: {
      id: orderId,
      note: updatedNote,
    },
  });
  if (errors) {
    const errorMessages = errors.map((e) => e.message).join(', ');
    throw new Error(`Failed to update order note: ${errorMessages}`);
  }

  if (data?.orderUpdate?.userErrors?.length) {
    const userErrorMessages = data.orderUpdate.userErrors
      .map((e) => `${e.field}: ${e.message}`)
      .join(', ');
    throw new Error(`Failed to update order note: ${userErrorMessages}`);
  }
  return data?.orderUpdate?.order?.note || '';
}

export async function updateWarehouse({
  warehouse,
  orderId,
}: {
  warehouse: NovaPoshtaWarehouse;
  orderId: string;
}) {
  const metafieldMutation = `#graphql
            mutation UpdateMetafield($metafields: [MetafieldsSetInput!]!) {
              metafieldsSet(metafields: $metafields) {
                metafields {
                  id
                  value
                }
                userErrors {
                  field
                  message
                }
              }
            }
          `;
  const variables = {
    metafields: [
      {
        ownerId: orderId,
        namespace: 'nova_poshta',
        key: 'recepient_warehouse',
        value: JSON.stringify(warehouse),
        type: 'json',
      },
    ],
  };
  const response = await makeGraphQLQuery(metafieldMutation, variables);
  return response;
}

/**
 * Save Nova Poshta declaration to order metafields
 * Supports multiple declarations per order by storing as array
 *
 * @param orderId - Shopify order GID
 * @param declaration - Declaration data to save
 * @param existingDeclarations - Array of existing declarations (optional)
 */
export async function saveDeclaration({
  orderId,
  declaration,
}: {
  orderId: string;
  declaration: {
    declarationRef: string;
    declarationNumber: string;
    estimatedDeliveryDate: string;
    cost: string;
    recipientName: string;
    cityRef: string;
    cityDescription: string;
    warehouseRef: string;
    warehouseDescription: string;
    createdAt: string;
  };
}) {
  const metafieldMutation = `#graphql
    mutation UpdateMetafield($metafields: [MetafieldsSetInput!]!) {
      metafieldsSet(metafields: $metafields) {
        metafields {
          id
          key
          value
        }
        userErrors {
          field
          message
        }
      }
    }
  `;

  // Save latest declaration to individual fields (backward compatibility)
  // Also save warehouse info separately
  const variables = {
    metafields: [
      {
        ownerId: orderId,
        namespace: 'nova_poshta',
        key: 'declaration_number',
        value: declaration.declarationNumber,
        type: 'single_line_text_field',
      },
      {
        ownerId: orderId,
        namespace: 'nova_poshta',
        key: 'declaration_ref',
        value: declaration.declarationRef,
        type: 'single_line_text_field',
      },
      {
        ownerId: orderId,
        namespace: 'nova_poshta',
        key: 'recepient_warehouse',
        value: JSON.stringify({
          cityRef: declaration.cityRef,
          cityDescription: declaration.cityDescription,
          warehouseRef: declaration.warehouseRef,
          warehouseDescription: declaration.warehouseDescription,
        }),
        type: 'json',
      },
    ],
  };

  const response = await makeGraphQLQuery(metafieldMutation, variables);

  if (response.errors || (response.data as any)?.metafieldsSet?.userErrors?.length) {
    console.error('❌ Failed to save declaration:', response);
    throw new Error('Failed to save declaration to order');
  }

  return response;
}

// The IP suffix is optional: it must never block or fail the note update.
async function makeIPMessage() {
  try {
    const response = await fetchWithTimeout(
      'https://api.ipify.org?format=json',
      {},
      5000,
      'ipify'
    );
    const data = await response.json();
    return data?.ip ? ` by ${data.ip}` : '';
  } catch (error) {
    console.error('Failed to get IP:', error);
    return '';
  }
}

export interface OrderResponse {
  nodes: {
    id: string;
    name: string;
    createdAt: string;
    phone: string;
    tags: string[];
    customer: {
      firstName: string;
      lastName: string;
    };
    shippingAddress: {
      phone: string;
      city: string;
      address1: string;
      firstName: string;
      lastName: string;
    };
    lineItems: {
      nodes: {
        title: string;
        unfulfilledQuantity: number;
        discountedUnitPriceSet: {
          shopMoney: {
            amount: string;
          };
        };
        variant: {
          sku: string;
          barcode: string;
          inventoryItem: {
            unitCost: {
              amount: string;
            };
          };
        };
        product: {
          id: string;
          deltaMetafield: {
            value: string;
          } | null;
          warrantyMetafield: {
            value: string;
          } | null;
        };
        customAttributes: {
          key: string;
          value: string;
        }[];
      }[];
    };
    paymentMetafield: {
      value: string;
    } | null;
  }[];
}

async function fetchVariantDetails(productId: string): Promise<any | null> {
  const variantQuery = `#graphql
      query GetVariantByProductId($id: ID!) {
        product(id: $id) {
          variants(first: 1) {
            nodes {
              sku
              barcode
              inventoryItem {
                unitCost {
                  amount
                }
              }
            }
          }
        }
      }`;
  try {
    const { data, errors } = await makeGraphQLQuery<{
      product: {
        variants: {
          nodes: {
            sku: string;
            barcode: string;
            inventoryItem: {
              unitCost: {
                amount: string;
              };
            };
          }[];
        };
      };
    }>(variantQuery, {
      id: productId,
    });
    if (errors) {
      console.error('GraphQL errors fetching variant:', errors);
      return null;
    }
    return data?.product?.variants?.nodes[0] || null;
  } catch (error) {
    console.error('Error fetching variant:', error);
    return null;
  }
}

export async function fetchOrdersData(
  ids: string[]
): Promise<OrderResponse['nodes'] | null> {
  const query = `#graphql
        query GetOrdersByIds($ids: [ID!]!) {
          nodes(ids: $ids) {
            ... on Order {
              id
              name
              createdAt
              phone
              tags
              customer {
                firstName
                lastName
              }
              shippingAddress {
                phone
                city
                address1
                firstName
                lastName
              }
              lineItems(first: 10) {
                nodes {
                  title
                  unfulfilledQuantity
                  discountedUnitPriceSet {
                    shopMoney {
                      amount
                    }
                  }
                  variant {
                    sku
                    barcode
                    inventoryItem {
                      unitCost {
                        amount
                      }
                    }
                  }
                  product {
                    id
                    deltaMetafield: metafield(namespace: "custom", key: "delta") {
                      value
                    }
                    warrantyMetafield: metafield(namespace: "custom", key: "warranty") {
                      value
                    }
                  }
                  customAttributes {
                    key
                    value
                  }
                }
              }
              paymentMetafield: metafield(namespace: "custom", key: "payment_method") {
                value
              }
            }
          }
        }`;

  try {
    const { data, errors } = await makeGraphQLQuery<{
      nodes: OrderResponse['nodes'];
    }>(query, { ids });
    if (errors) {
      console.error('GraphQL errors fetching orders:', errors);
      return null;
    }

    const orders = data?.nodes || null;
    if (!orders) return null;

    for (const order of orders) {
      order.lineItems.nodes = order.lineItems.nodes.filter(
        (item) => item.unfulfilledQuantity > 0
      );
    }

    // For each order's line item, if variant is null (which is a known quirk), fetch variant details using product id.
    for (const order of orders) {
      for (const item of order.lineItems.nodes) {
        if (!item.variant && item.product?.id) {
          const variantDetails = await fetchVariantDetails(item.product.id);
          if (variantDetails) {
            item.variant = variantDetails;
          }
        }
      }
    }
    return orders;
  } catch (error) {
    console.error('Error fetching orders:', error);
    return null;
  }
}
