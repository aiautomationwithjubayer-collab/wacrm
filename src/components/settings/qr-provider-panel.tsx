'use client';

import { useEffect, useState } from 'react';
import {
  CheckCircle2,
  XCircle,
  Loader2,
  Zap,
  RotateCcw,
  QrCode,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import type { useQrProvider } from './use-qr-provider';

/**
 * Shared UI for a self-hosted, QR-code-pairing WhatsApp connection tab
 * (evolution-api, WaSenderAPI). Both providers' settings sections are
 * structurally identical — connection status, a small credentials
 * form, a Connect button, a QR card, and a Disconnect button — so this
 * renders from props instead of duplicating the JSX per provider.
 */
export function QrProviderPanel({
  qrState,
  title,
  description,
  connectedLabel,
  notConnectedLabel,
  showBaseUrl = false,
  baseUrlLabel = 'Server URL',
  baseUrlPlaceholder = 'http://localhost:8080',
  apiKeyLabel,
  apiKeyPlaceholder,
  instanceLabel,
  instancePlaceholder,
  onConnect,
  howItWorks,
  note,
}: {
  qrState: ReturnType<typeof useQrProvider>;
  title: string;
  description: string;
  connectedLabel: (instanceName: string) => string;
  notConnectedLabel: string;
  showBaseUrl?: boolean;
  baseUrlLabel?: string;
  baseUrlPlaceholder?: string;
  apiKeyLabel: string;
  apiKeyPlaceholder: string;
  instanceLabel: string;
  instancePlaceholder: string;
  onConnect: (fields: { baseUrl: string; apiKey: string; instanceName: string }) => Promise<void>;
  howItWorks: string[];
  note?: string;
}) {
  const {
    connected,
    status,
    configured,
    connecting,
    qr,
    qrExpiresAt,
    instanceName,
    setInstanceName,
    baseUrl,
    setBaseUrl,
    refreshQr,
  } = qrState;

  // API key is never hydrated from the server (it's write-only, like
  // the Meta access token) — stays purely local until Connect is clicked.
  const [apiKey, setApiKey] = useState('');

  // Checked on a timer (not computed inline during render, which would
  // call the impure `Date.now()` on every render pass) so the "expired"
  // hint appears within a second of the QR actually expiring. The first
  // check is deferred via `setTimeout` rather than called synchronously
  // in the effect body, per the react-hooks set-state-in-effect rule.
  const [qrExpired, setQrExpired] = useState(false);
  useEffect(() => {
    if (!qrExpiresAt) {
      const t = setTimeout(() => setQrExpired(false), 0);
      return () => clearTimeout(t);
    }
    const expiresAtMs = new Date(qrExpiresAt).getTime();
    const check = () => setQrExpired(Date.now() >= expiresAtMs);
    const t = setTimeout(check, 0);
    const interval = setInterval(check, 1000);
    return () => {
      clearTimeout(t);
      clearInterval(interval);
    };
  }, [qrExpiresAt]);

  return (
    <div className="grid gap-6 lg:grid-cols-[1fr_380px]">
      <div className="space-y-6">
        <Alert className="bg-card border-border">
          <div className="flex items-center gap-2">
            {connected ? (
              <CheckCircle2 className="size-4 text-primary" />
            ) : (
              <XCircle className="size-4 text-red-500" />
            )}
            <AlertTitle className="text-foreground mb-0">
              {connected ? 'Connected' : 'Not connected'}
            </AlertTitle>
          </div>
          <AlertDescription className="text-muted-foreground">
            {connected
              ? connectedLabel(instanceName)
              : status === 'qr_pending'
                ? 'Instance created — scan the QR code below with WhatsApp on your phone.'
                : notConnectedLabel}
          </AlertDescription>
        </Alert>

        <Card>
          <CardHeader>
            <CardTitle className="text-foreground">{title}</CardTitle>
            <CardDescription className="text-muted-foreground">{description}</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            {showBaseUrl && (
              <div className="space-y-2">
                <Label className="text-muted-foreground">{baseUrlLabel}</Label>
                <Input
                  placeholder={baseUrlPlaceholder}
                  value={baseUrl}
                  onChange={(e) => setBaseUrl(e.target.value)}
                  disabled={configured}
                  className="bg-muted border-border text-foreground placeholder:text-muted-foreground"
                />
              </div>
            )}
            <div className="space-y-2">
              <Label className="text-muted-foreground">{apiKeyLabel}</Label>
              <Input
                type="password"
                placeholder={apiKeyPlaceholder}
                value={apiKey}
                onChange={(e) => setApiKey(e.target.value)}
                disabled={configured}
                className="bg-muted border-border text-foreground placeholder:text-muted-foreground"
              />
            </div>
            <div className="space-y-2">
              <Label className="text-muted-foreground">{instanceLabel}</Label>
              <Input
                placeholder={instancePlaceholder}
                value={instanceName}
                onChange={(e) => setInstanceName(e.target.value)}
                disabled={configured}
                className="bg-muted border-border text-foreground placeholder:text-muted-foreground"
              />
            </div>
          </CardContent>
        </Card>

        {!configured && (
          <Button
            onClick={() => onConnect({ baseUrl, apiKey, instanceName })}
            disabled={connecting}
            className="bg-primary hover:bg-primary/90 text-primary-foreground"
          >
            {connecting ? (
              <>
                <Loader2 className="size-4 animate-spin" />
                Connecting…
              </>
            ) : (
              <>
                <QrCode className="size-4" />
                Connect
              </>
            )}
          </Button>
        )}

        {configured && !connected && (
          <Card>
            <CardHeader>
              <CardTitle className="text-foreground text-base">Scan to connect</CardTitle>
              <CardDescription className="text-muted-foreground">
                Open WhatsApp on your phone → Linked Devices → Link a Device, then scan this code.
              </CardDescription>
            </CardHeader>
            <CardContent className="flex flex-col items-center gap-3">
              {qr ? (
                <img
                  src={qr.startsWith('data:') ? qr : `data:image/png;base64,${qr}`}
                  alt="WhatsApp pairing QR code"
                  className="size-56 rounded-lg border border-border bg-white p-2"
                />
              ) : (
                <div className="flex size-56 items-center justify-center rounded-lg border border-border bg-muted">
                  <Loader2 className="size-6 animate-spin text-muted-foreground" />
                </div>
              )}
              {qrExpired && (
                <p className="text-xs text-amber-400">QR code expired — fetching a new one…</p>
              )}
              <Button
                variant="outline"
                size="sm"
                onClick={refreshQr}
                className="border-border text-muted-foreground hover:text-foreground hover:bg-muted"
              >
                <Zap className="size-3.5" />
                Refresh QR
              </Button>
            </CardContent>
          </Card>
        )}

        {configured && (
          <Button
            variant="outline"
            onClick={qrState.disconnect}
            className="border-red-900 text-red-400 hover:text-red-300 hover:bg-red-950/40"
          >
            <RotateCcw className="size-4" />
            Disconnect
          </Button>
        )}
      </div>

      <div>
        <Card>
          <CardHeader>
            <CardTitle className="text-foreground text-base">How it works</CardTitle>
            <CardDescription className="text-muted-foreground">
              A quick overview of this connection.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <ol className="list-decimal list-inside space-y-2 text-sm text-muted-foreground">
              {howItWorks.map((step, i) => (
                <li key={i}>{step}</li>
              ))}
            </ol>
            {note && (
              <p className="mt-4 text-xs text-muted-foreground leading-relaxed">{note}</p>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
