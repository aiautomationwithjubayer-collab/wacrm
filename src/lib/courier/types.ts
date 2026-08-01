// ============================================================
// Shared courier-provider result shape. Both Steadfast and Pathao
// adapters normalize to this so calling code (place-order tool, the
// manual "Book Courier" button) never branches by provider.
// ============================================================

export interface CourierBookingResult {
  consignmentId: string
  trackingCode: string
  status: string
}

export class CourierError extends Error {}
