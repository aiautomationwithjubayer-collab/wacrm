'use client';

import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { Loader2, Truck, CheckCircle2, RotateCcw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { SettingsPanelHead } from './settings-panel-head';

type CourierProvider = 'steadfast' | 'pathao';

export function CourierSettings() {
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [configured, setConfigured] = useState(false);
  const [provider, setProvider] = useState<CourierProvider>('steadfast');

  const [steadfastApiKey, setSteadfastApiKey] = useState('');
  const [steadfastSecretKey, setSteadfastSecretKey] = useState('');

  const [pathaoClientId, setPathaoClientId] = useState('');
  const [pathaoClientSecret, setPathaoClientSecret] = useState('');
  const [pathaoUsername, setPathaoUsername] = useState('');
  const [pathaoPassword, setPathaoPassword] = useState('');
  const [pathaoStoreId, setPathaoStoreId] = useState('');
  const [pathaoCityId, setPathaoCityId] = useState('');
  const [pathaoZoneId, setPathaoZoneId] = useState('');
  const [pathaoAreaId, setPathaoAreaId] = useState('');

  async function fetchConfig() {
    setLoading(true);
    try {
      const res = await fetch('/api/courier-config');
      const data = await res.json();
      setConfigured(Boolean(data.configured));
      if (data.provider) setProvider(data.provider);
      if (data.pathao_store_id) setPathaoStoreId(data.pathao_store_id);
      if (data.pathao_default_city_id) setPathaoCityId(data.pathao_default_city_id);
      if (data.pathao_default_zone_id) setPathaoZoneId(data.pathao_default_zone_id);
      if (data.pathao_default_area_id) setPathaoAreaId(data.pathao_default_area_id);
    } catch {
      toast.error('Failed to load courier settings');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    fetchConfig();
  }, []);

  async function handleSave() {
    setSaving(true);
    try {
      const payload: Record<string, unknown> =
        provider === 'steadfast'
          ? { provider, steadfast_api_key: steadfastApiKey, steadfast_secret_key: steadfastSecretKey }
          : {
              provider,
              pathao_client_id: pathaoClientId,
              pathao_client_secret: pathaoClientSecret,
              pathao_username: pathaoUsername,
              pathao_password: pathaoPassword,
              pathao_store_id: pathaoStoreId,
              pathao_default_city_id: pathaoCityId,
              pathao_default_zone_id: pathaoZoneId,
              pathao_default_area_id: pathaoAreaId,
            };

      const res = await fetch('/api/courier-config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok) {
        toast.error(data.error || 'Failed to save courier settings');
        return;
      }
      toast.success('Courier account connected.');
      await fetchConfig();
    } catch {
      toast.error('Failed to save courier settings');
    } finally {
      setSaving(false);
    }
  }

  async function handleRemove() {
    if (!confirm('Remove the connected courier account?')) return;
    try {
      const res = await fetch('/api/courier-config', { method: 'DELETE' });
      const data = await res.json();
      if (!res.ok) {
        toast.error(data.error || 'Failed to remove courier settings');
        return;
      }
      toast.success('Courier account removed.');
      setConfigured(false);
    } catch {
      toast.error('Failed to remove courier settings');
    }
  }

  if (loading) {
    return (
      <section className="animate-in fade-in-50 duration-200">
        <SettingsPanelHead title="Courier" description="Connect Steadfast or Pathao for automatic shipment booking." />
        <div className="flex items-center justify-center py-12">
          <Loader2 className="size-6 animate-spin text-primary" />
        </div>
      </section>
    );
  }

  return (
    <section className="animate-in fade-in-50 duration-200">
      <SettingsPanelHead title="Courier" description="Connect Steadfast or Pathao for automatic shipment booking." />

      <div className="space-y-6">
        {configured && (
          <div className="flex items-center gap-2 rounded-md border border-emerald-800/50 bg-emerald-950/30 px-3 py-2 text-sm text-emerald-300">
            <CheckCircle2 className="size-4" />
            Connected to {provider === 'steadfast' ? 'Steadfast' : 'Pathao'}.
          </div>
        )}

        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <Truck className="size-4 text-primary" />
              Courier provider
            </CardTitle>
            <CardDescription>Used by the AI agent&apos;s place_order/check_delivery_status tools, and the manual &quot;Book Courier&quot; button.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="space-y-2">
              <Label>Provider</Label>
              <Select value={provider} onValueChange={(v) => setProvider(v as CourierProvider)} disabled={configured}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="steadfast">Steadfast</SelectItem>
                  <SelectItem value="pathao">Pathao</SelectItem>
                </SelectContent>
              </Select>
            </div>

            {provider === 'steadfast' ? (
              <>
                <div className="space-y-2">
                  <Label>API Key</Label>
                  <Input type="password" value={steadfastApiKey} onChange={(e) => setSteadfastApiKey(e.target.value)} disabled={configured} />
                </div>
                <div className="space-y-2">
                  <Label>Secret Key</Label>
                  <Input type="password" value={steadfastSecretKey} onChange={(e) => setSteadfastSecretKey(e.target.value)} disabled={configured} />
                </div>
              </>
            ) : (
              <>
                <div className="grid gap-4 sm:grid-cols-2">
                  <div className="space-y-2">
                    <Label>Client ID</Label>
                    <Input value={pathaoClientId} onChange={(e) => setPathaoClientId(e.target.value)} disabled={configured} />
                  </div>
                  <div className="space-y-2">
                    <Label>Client Secret</Label>
                    <Input type="password" value={pathaoClientSecret} onChange={(e) => setPathaoClientSecret(e.target.value)} disabled={configured} />
                  </div>
                  <div className="space-y-2">
                    <Label>Username</Label>
                    <Input value={pathaoUsername} onChange={(e) => setPathaoUsername(e.target.value)} disabled={configured} />
                  </div>
                  <div className="space-y-2">
                    <Label>Password</Label>
                    <Input type="password" value={pathaoPassword} onChange={(e) => setPathaoPassword(e.target.value)} disabled={configured} />
                  </div>
                  <div className="space-y-2">
                    <Label>Store ID</Label>
                    <Input value={pathaoStoreId} onChange={(e) => setPathaoStoreId(e.target.value)} disabled={configured} />
                  </div>
                  <div className="space-y-2">
                    <Label>Default City ID</Label>
                    <Input value={pathaoCityId} onChange={(e) => setPathaoCityId(e.target.value)} disabled={configured} />
                  </div>
                  <div className="space-y-2">
                    <Label>Default Zone ID</Label>
                    <Input value={pathaoZoneId} onChange={(e) => setPathaoZoneId(e.target.value)} disabled={configured} />
                  </div>
                  <div className="space-y-2">
                    <Label>Default Area ID</Label>
                    <Input value={pathaoAreaId} onChange={(e) => setPathaoAreaId(e.target.value)} disabled={configured} />
                  </div>
                </div>
                <p className="text-xs text-muted-foreground">
                  City/zone/area ids come from Pathao&apos;s own city/zone/area list API — look these up once in your Pathao merchant dashboard.
                </p>
              </>
            )}
          </CardContent>
        </Card>

        {!configured ? (
          <Button onClick={handleSave} disabled={saving} className="bg-primary hover:bg-primary/90 text-primary-foreground">
            {saving && <Loader2 className="mr-2 size-4 animate-spin" />}
            Connect & Verify
          </Button>
        ) : (
          <Button variant="outline" onClick={handleRemove} className="border-red-900 text-red-400 hover:text-red-300 hover:bg-red-950/40">
            <RotateCcw className="size-4" />
            Disconnect
          </Button>
        )}
      </div>
    </section>
  );
}
