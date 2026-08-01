'use client';

import { useState } from 'react';
import { CheckCircle2, XCircle, Loader2, Zap, RotateCcw, Copy } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import type { useQrProvider } from './use-qr-provider';

/**
 * WaSenderAPI-specific connection UI. Deliberately NOT the same
 * component as `QrProviderPanel` (used for evolution-api): WaSenderAPI
 * has no session-creation, QR, or webhook-registration API — pairing
 * and webhook setup both happen on the user's WaSenderAPI dashboard,
 * not in-app. This panel's job is to collect the Bearer token, hand
 * back the exact webhook URL to paste over there, and poll `/status`
 * until WaSenderAPI reports the session connected.
 */
export function WasenderConnectPanel({ qrState }: { qrState: ReturnType<typeof useQrProvider> }) {
  const { connected, configured, connecting, baseUrl, setBaseUrl, webhookUrl, connect, disconnect, refreshQr } =
    qrState;
  const [apiKey, setApiKey] = useState('');

  function copyWebhookUrl() {
    navigator.clipboard.writeText(webhookUrl);
    toast.success('Webhook URL copied to clipboard');
  }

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
              ? 'Your WaSenderAPI session is paired and receiving messages.'
              : configured
                ? "Token saved — waiting for your WaSenderAPI session to report connected. Make sure you've pasted the webhook URL below into your WaSenderAPI dashboard."
                : 'Connect your WaSenderAPI account to pair a WhatsApp number — no server to run yourself, requires a WaSenderAPI subscription.'}
          </AlertDescription>
        </Alert>

        <Card>
          <CardHeader>
            <CardTitle className="text-foreground">WaSenderAPI</CardTitle>
            <CardDescription className="text-muted-foreground">
              WaSenderAPI has no in-app pairing — connect your number on{' '}
              <a
                href="https://wasenderapi.com"
                target="_blank"
                rel="noopener noreferrer"
                className="text-primary hover:underline"
              >
                wasenderapi.com
              </a>{' '}
              first, then paste that session&apos;s Personal Access Token here.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="space-y-2">
              <Label className="text-muted-foreground">Personal Access Token</Label>
              <Input
                type="password"
                placeholder="WaSenderAPI Bearer token"
                value={apiKey}
                onChange={(e) => setApiKey(e.target.value)}
                disabled={configured}
                className="bg-muted border-border text-foreground placeholder:text-muted-foreground"
              />
            </div>
            <div className="space-y-2">
              <Label className="text-muted-foreground">
                Server URL <span className="text-muted-foreground">(optional — self-hosted WaSenderAPI only)</span>
              </Label>
              <Input
                placeholder="https://www.wasenderapi.com/api"
                value={baseUrl}
                onChange={(e) => setBaseUrl(e.target.value)}
                disabled={configured}
                className="bg-muted border-border text-foreground placeholder:text-muted-foreground"
              />
            </div>
          </CardContent>
        </Card>

        {!configured && (
          <Button
            onClick={async () => {
              if (!apiKey.trim()) {
                toast.error('Personal Access Token is required');
                return;
              }
              await connect({ api_key: apiKey.trim(), base_url: baseUrl.trim() || undefined });
            }}
            disabled={connecting}
            className="bg-primary hover:bg-primary/90 text-primary-foreground"
          >
            {connecting ? (
              <>
                <Loader2 className="size-4 animate-spin" />
                Saving…
              </>
            ) : (
              'Save & Verify'
            )}
          </Button>
        )}

        {configured && !connected && webhookUrl && (
          <Card>
            <CardHeader>
              <CardTitle className="text-foreground text-base">Paste this into WaSenderAPI</CardTitle>
              <CardDescription className="text-muted-foreground">
                In your WaSenderAPI dashboard → your session → Webhook settings, paste this URL.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-3">
              <div className="flex gap-2">
                <Input
                  readOnly
                  value={webhookUrl}
                  className="bg-muted border-border text-muted-foreground font-mono text-sm"
                />
                <Button
                  variant="outline"
                  size="icon"
                  onClick={copyWebhookUrl}
                  className="shrink-0 border-border text-muted-foreground hover:text-foreground hover:bg-muted"
                >
                  <Copy className="size-4" />
                </Button>
              </div>
              <Button
                variant="outline"
                size="sm"
                onClick={refreshQr}
                className="border-border text-muted-foreground hover:text-foreground hover:bg-muted"
              >
                <Zap className="size-3.5" />
                Check status now
              </Button>
            </CardContent>
          </Card>
        )}

        {configured && (
          <Button
            variant="outline"
            onClick={disconnect}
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
              <li>Subscribe at wasenderapi.com and connect your WhatsApp number there (their QR pairing).</li>
              <li>Copy that session&apos;s Personal Access Token and paste it above, then click Save & Verify.</li>
              <li>Copy the webhook URL shown here and paste it into that session&apos;s webhook settings on WaSenderAPI.</li>
              <li>Once WaSenderAPI reports the session connected, messages flow into the same shared inbox as any other connection.</li>
            </ol>
            <p className="mt-4 text-xs text-muted-foreground leading-relaxed">
              Note: WaSenderAPI exposes no API for pairing or webhook setup — both steps above
              happen on their dashboard, not here. This v1 connection also handles text messages
              only (the Official Meta Cloud API tab supports media, templates, and broadcasts).
            </p>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
