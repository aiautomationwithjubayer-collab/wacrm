/**
 * Pathao Courier (Bangladesh) API client.
 *
 * Confirmed endpoints (cross-checked against a working reference
 * implementation): base `https://api-hermes.pathao.com`. Auth is OAuth2
 * password grant at `/aladdin/api/v1/issue-token`, fetched fresh on every
 * call (not cached) — matches the reference exactly rather than adding
 * token-caching complexity that wasn't verified to be safe. `POST
 * /aladdin/api/v1/orders` needs `store_id` plus RESOLVED `city`/`zone`/
 * `area` ids (not free-text addresses) — these come from
 * `courier_settings.pathao_default_*`, configured once in Settings.
 */

import { CourierError, type CourierBookingResult } from './types'

const PATHAO_BASE_URL = 'https://api-hermes.pathao.com'

export interface PathaoCredentials {
  clientId: string
  clientSecret: string
  username: string
  password: string
  storeId: string
  defaultCityId: string
  defaultZoneId: string
  defaultAreaId: string
}

async function throwPathaoError(response: Response, fallback: string): Promise<never> {
  let message = fallback
  try {
    const data = (await response.json()) as { message?: string; errors?: unknown }
    if (data.message) message = data.message
  } catch {
    // response body wasn't JSON — keep the fallback
  }
  throw new CourierError(message)
}

async function issueToken(creds: PathaoCredentials): Promise<string> {
  const response = await fetch(`${PATHAO_BASE_URL}/aladdin/api/v1/issue-token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      client_id: creds.clientId,
      client_secret: creds.clientSecret,
      username: creds.username,
      password: creds.password,
      grant_type: 'password',
    }),
  })
  if (!response.ok) {
    await throwPathaoError(response, `Pathao issue-token failed: ${response.status}`)
  }
  const data = (await response.json()) as { access_token?: string }
  if (!data.access_token) throw new CourierError('Pathao issue-token returned no access_token')
  return data.access_token
}

export interface CreatePathaoOrderArgs {
  invoice: string
  recipientName: string
  recipientPhone: string
  recipientAddress: string
  codAmount: number
  note?: string
}

export async function pathaoCreateOrder(
  creds: PathaoCredentials,
  args: CreatePathaoOrderArgs,
): Promise<CourierBookingResult> {
  const token = await issueToken(creds)
  const response = await fetch(`${PATHAO_BASE_URL}/aladdin/api/v1/orders`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      store_id: creds.storeId,
      merchant_order_id: args.invoice,
      recipient_name: args.recipientName,
      recipient_phone: args.recipientPhone,
      recipient_address: args.recipientAddress,
      recipient_city: creds.defaultCityId,
      recipient_zone: creds.defaultZoneId,
      recipient_area: creds.defaultAreaId,
      delivery_type: 48,
      item_type: 2,
      special_instruction: args.note,
      item_quantity: 1,
      item_weight: 0.5,
      amount_to_collect: args.codAmount,
    }),
  })
  if (!response.ok) {
    await throwPathaoError(response, `Pathao create order failed: ${response.status}`)
  }
  const data = (await response.json()) as {
    data?: { consignment_id?: string; tracking_code?: string; order_status?: string }
  }
  const d = data.data
  if (!d?.consignment_id || !d.tracking_code) {
    throw new CourierError('Pathao order create returned no consignment')
  }
  return {
    consignmentId: d.consignment_id,
    trackingCode: d.tracking_code,
    status: d.order_status ?? 'pending',
  }
}

export async function pathaoGetStatus(
  creds: PathaoCredentials,
  consignmentId: string,
): Promise<string> {
  const token = await issueToken(creds)
  const response = await fetch(`${PATHAO_BASE_URL}/aladdin/api/v1/orders/${consignmentId}/info`, {
    headers: { Authorization: `Bearer ${token}` },
  })
  if (!response.ok) {
    await throwPathaoError(response, `Pathao status check failed: ${response.status}`)
  }
  const data = (await response.json()) as { data?: { order_status?: string } }
  return data.data?.order_status ?? 'unknown'
}

/** Attempts the token grant only — invalid credentials fail here before
 *  ever reaching an order-create call. */
export async function pathaoVerifyCredentials(creds: PathaoCredentials): Promise<boolean> {
  try {
    await issueToken(creds)
    return true
  } catch {
    return false
  }
}
