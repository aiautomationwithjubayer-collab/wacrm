'use client';

import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { ShoppingCart, Loader2, Truck } from 'lucide-react';
import { toast } from 'sonner';

interface Order {
  id: string;
  fields: Record<string, unknown>;
  quantity: number;
  unit_price: number | null;
  status: 'awaiting_info' | 'confirmed' | 'cancelled';
  delivery_address: string | null;
  phone: string | null;
  courier_status: string | null;
  courier_tracking_code: string | null;
  created_at: string;
}

const STATUS_STYLE: Record<Order['status'], string> = {
  awaiting_info: 'bg-amber-950/40 text-amber-300',
  confirmed: 'bg-emerald-950/40 text-emerald-300',
  cancelled: 'bg-red-950/40 text-red-300',
};

export default function OrdersPage() {
  const [orders, setOrders] = useState<Order[]>([]);
  const [loading, setLoading] = useState(true);
  const [bookingId, setBookingId] = useState<string | null>(null);

  async function fetchOrders() {
    setLoading(true);
    try {
      const res = await fetch('/api/orders');
      const data = await res.json();
      if (res.ok) setOrders(data.orders ?? []);
      else toast.error(data.error || 'Failed to load orders');
    } catch {
      toast.error('Failed to load orders');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    fetchOrders();
  }, []);

  async function handleBookCourier(id: string) {
    setBookingId(id);
    try {
      const res = await fetch(`/api/orders/${id}/book-courier`, { method: 'POST' });
      const data = await res.json();
      if (!res.ok) {
        toast.error(data.error || 'Failed to book courier');
        return;
      }
      toast.success(`Booked — tracking code: ${data.booking.trackingCode}`);
      await fetchOrders();
    } catch {
      toast.error('Failed to book courier');
    } finally {
      setBookingId(null);
    }
  }

  if (loading) {
    return (
      <div className="flex h-64 items-center justify-center">
        <Loader2 className="h-6 w-6 animate-spin text-primary" />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-foreground">Orders</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Orders placed by customers or your AI agent over WhatsApp.
        </p>
      </div>

      {orders.length === 0 ? (
        <div className="flex h-64 flex-col items-center justify-center rounded-xl border border-border bg-card">
          <ShoppingCart className="mb-3 h-10 w-10 text-muted-foreground" />
          <p className="text-sm font-medium text-foreground">No orders yet</p>
          <p className="mt-1 text-xs text-muted-foreground">
            Orders placed via the AI agent (place_order tool) will show up here.
          </p>
        </div>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-border bg-card">
          <Table>
            <TableHeader>
              <TableRow className="border-border hover:bg-transparent">
                <TableHead className="text-muted-foreground">Order</TableHead>
                <TableHead className="hidden text-muted-foreground md:table-cell">Address</TableHead>
                <TableHead className="text-right text-muted-foreground">Amount</TableHead>
                <TableHead className="text-muted-foreground">Status</TableHead>
                <TableHead className="hidden text-muted-foreground lg:table-cell">Courier</TableHead>
                <TableHead className="text-right text-muted-foreground">Actions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {orders.map((o) => (
                <TableRow key={o.id} className="border-border">
                  <TableCell className="font-mono text-xs text-foreground">{o.id.slice(0, 8)}</TableCell>
                  <TableCell className="hidden text-muted-foreground md:table-cell">
                    {o.delivery_address ?? '—'}
                  </TableCell>
                  <TableCell className="text-right tabular-nums text-muted-foreground">
                    {o.unit_price !== null ? `${(o.unit_price * o.quantity).toFixed(2)}` : '—'}
                  </TableCell>
                  <TableCell>
                    <span className={`rounded-full px-2 py-0.5 text-xs ${STATUS_STYLE[o.status]}`}>
                      {o.status}
                    </span>
                  </TableCell>
                  <TableCell className="hidden text-muted-foreground lg:table-cell">
                    {o.courier_tracking_code ? `${o.courier_status ?? ''} (${o.courier_tracking_code})` : '—'}
                  </TableCell>
                  <TableCell className="text-right">
                    {!o.courier_tracking_code && o.status === 'confirmed' && (
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => handleBookCourier(o.id)}
                        disabled={bookingId === o.id}
                      >
                        {bookingId === o.id ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <Truck className="h-3.5 w-3.5" />
                        )}
                        Book Courier
                      </Button>
                    )}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
    </div>
  );
}
