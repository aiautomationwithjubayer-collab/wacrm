/**
 * Steadfast Courier Ltd (Bangladesh) API client.
 *
 * Confirmed endpoints (cross-checked against a working reference
 * implementation): base `https://portal.packzy.com/api/v1`, header auth
 * `Api-Key` / `Secret-Key`. `POST /create_order` creates a consignment;
 * `GET /status_by_cid|invoice|trackingcode/{id}` checks status.
 */

import { CourierError, type CourierBookingResult } from './types'

const STEADFAST_BASE_URL = 'https://portal.packzy.com/api/v1'

export interface SteadfastCredentials {
  apiKey: string
  secretKey: string
}

function headers(creds: SteadfastCredentials): Record<string, string> {
  return {
    'Api-Key': creds.apiKey,
    'Secret-Key': creds.secretKey,
    'Content-Type': 'application/json',
  }
}

async function throwSteadfastError(response: Response, fallback: string): Promise<never> {
  let message = fallback
  try {
    const data = (await response.json()) as { message?: string; errors?: unknown }
    if (data.message) message = data.message
  } catch {
    // response body wasn't JSON — keep the fallback
  }
  throw new CourierError(message)
}

export interface CreateSteadfastOrderArgs {
  invoice: string
  recipientName: string
  recipientPhone: string
  recipientAddress: string
  codAmount: number
  note?: string
}

export async function steadfastCreateOrder(
  creds: SteadfastCredentials,
  args: CreateSteadfastOrderArgs,
): Promise<CourierBookingResult> {
  const response = await fetch(`${STEADFAST_BASE_URL}/create_order`, {
    method: 'POST',
    headers: headers(creds),
    body: JSON.stringify({
      invoice: args.invoice,
      recipient_name: args.recipientName,
      recipient_phone: args.recipientPhone,
      recipient_address: args.recipientAddress,
      cod_amount: args.codAmount,
      note: args.note,
    }),
  })
  if (!response.ok) {
    await throwSteadfastError(response, `Steadfast create_order failed: ${response.status}`)
  }
  const data = (await response.json()) as {
    consignment?: { consignment_id?: string | number; tracking_code?: string; status?: string }
  }
  const c = data.consignment
  if (!c?.consignment_id || !c.tracking_code) {
    throw new CourierError('Steadfast create_order returned no consignment')
  }
  return {
    consignmentId: String(c.consignment_id),
    trackingCode: c.tracking_code,
    status: c.status ?? 'pending',
  }
}

export interface GetSteadfastStatusArgs {
  consignmentId?: string
  invoice?: string
  trackingCode?: string
}

export async function steadfastGetStatus(
  creds: SteadfastCredentials,
  args: GetSteadfastStatusArgs,
): Promise<string> {
  const path = args.consignmentId
    ? `status_by_cid/${args.consignmentId}`
    : args.invoice
      ? `status_by_invoice/${args.invoice}`
      : args.trackingCode
        ? `status_by_trackingcode/${args.trackingCode}`
        : null
  if (!path) {
    throw new CourierError('steadfastGetStatus requires consignmentId, invoice, or trackingCode')
  }
  const response = await fetch(`${STEADFAST_BASE_URL}/${path}`, { headers: headers(creds) })
  if (!response.ok) {
    await throwSteadfastError(response, `Steadfast status check failed: ${response.status}`)
  }
  const data = (await response.json()) as { delivery_status?: string }
  return data.delivery_status ?? 'unknown'
}

/** Pings a bogus consignment id — 401/403 means bad credentials, any
 *  other response (including a clean 404) means the key pair is valid. */
export async function steadfastVerifyCredentials(creds: SteadfastCredentials): Promise<boolean> {
  const response = await fetch(`${STEADFAST_BASE_URL}/status_by_cid/0`, { headers: headers(creds) })
  return response.status !== 401 && response.status !== 403
}
