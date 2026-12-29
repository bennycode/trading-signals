type ClientIdSupport = {maxLength: number; name: string; supported: boolean};

/**
 * Refuses a client id this broker would drop: an order its caller believes is protected against a
 * second placement must not be sent without that protection.
 */
export function acceptedClientOrderId(
  options: {clientOrderId?: string},
  venue: ClientIdSupport
): {clientOrderId?: string} {
  if (options.clientOrderId === undefined) {
    return {};
  }
  if (!venue.supported) {
    throw new Error(`${venue.name} does not keep client order ids, so "${options.clientOrderId}" cannot be sent.`);
  }
  // An empty id is no id: a venue makes one up, and a retry would place a second order.
  if (options.clientOrderId === '') {
    throw new Error(`${venue.name} cannot place an order under an empty client order id.`);
  }
  if (options.clientOrderId.length > venue.maxLength) {
    throw new Error(
      `Client order id "${options.clientOrderId}" is longer than the ${venue.maxLength} characters ${venue.name} accepts.`
    );
  }
  return {clientOrderId: options.clientOrderId};
}
