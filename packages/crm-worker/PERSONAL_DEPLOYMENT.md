# Persönliches CRM mit Cloudflare Access

Diese Anleitung gilt für eine neue Installation unter `production`. Das CRM akzeptiert genau eine E-Mail-Adresse. Cloudflare Access versendet den Einmalcode. Die lokale Entwicklung und `dev` verwenden weiterhin die normale CRM-Anmeldung.

## 1. Konto und Zugriffsregel

1. Im Cloudflare-Konto eine [workers.dev-Subdomain](https://developers.cloudflare.com/workers/configuration/routing/workers-dev/) einrichten. Die Zieladresse lautet `twenty-crm-extended-production.<deine-subdomain>.workers.dev`. Der Workspace speichert diese Adresse beim ersten Aufruf. Ein späterer Wechsel erfordert eine Migration.
2. [Zero Trust Free](https://developers.cloudflare.com/cloudflare-one/setup/) einrichten. Den Team-Hostnamen wie `mein-team.cloudflareaccess.com` ohne Protokoll und Pfad notieren. [One-time PIN](https://developers.cloudflare.com/cloudflare-one/integrations/identity-providers/one-time-pin/) als Anmeldemethode aktivieren.
3. In Zero Trust unter **Access controls → Applications** eine [Self-hosted-Anwendung für den Hostnamen](https://developers.cloudflare.com/workers/configuration/cloudflare-access/) anlegen. Den vollständigen Zielhost ohne Pfad verwenden. Falls der Host erst nach einer Veröffentlichung auswählbar ist, zunächst einen leeren Worker mit dem Namen `twenty-crm-extended-production` im Dashboard anlegen. Keine fremde Anwendung überschreiben.
4. Eine einzige **Allow**-Regel mit **Include → Emails** und deiner genauen Adresse setzen. Nur **One-time PIN** für diese Anwendung auswählen. Breite Standardregeln und Bypass-Regeln entfernen. Den **Application Audience (AUD) Tag** der Anwendung kopieren.
5. [R2 Standard](https://developers.cloudflare.com/r2/get-started/) für Anhänge aktivieren. Der Checkout ist separat. Oberhalb der [Freimengen](https://developers.cloudflare.com/r2/pricing/) können Kosten anfallen. Für den Anmeldecode brauchst du keinen eigenen E-Mail-Versand.
6. Im [Cloudflare-Dashboard](https://dash.cloudflare.com/) unter **Manage Account → Billing → Billable Usage → Create budget alert** die eigene E-Mail-Adresse eintragen. Wenn verfügbar, Warnungen für 1, 5 und 10 USD anlegen. Diese [Budgetwarnungen](https://developers.cloudflare.com/billing/manage/budget-alerts/) gelten für das gesamte Konto. Sie stoppen keine Nutzung. Prüfe, wie viel R2 andere Projekte bereits verbrauchen.

### Optionale Speicher- und Kostenlimits

- Für diese neue Installation einen eigenen leeren Bucket `twenty-files-extended-production` benutzen. Die Skripte prüfen bei Provisionierung und Deployment R2 Standard, deaktiviertes öffentliches `r2.dev` und keine eigenen Domains. Bei einer Abweichung brechen sie ab. Keine externen Zugriffe, öffentlichen Domains oder Lifecycle-Regeln zum Wechsel der Speicherklasse einrichten.
- Die persönliche Produktionsvorlage aktiviert die Limits unabhängig von Cloudflare Access. Lokal und in `dev` sind sie standardmäßig aus. In `.wrangler/production.env` kannst du die Werte aus Schritt 2 ändern. Die Änderungen werden beim nächsten Deployment wirksam.
- Offene Uploads und ausstehende Löschungen belegen Speicher bis zur Bereinigung. Bei vollem Speicher Anhänge entfernen und die Bereinigung abwarten.
- Ein Übertragungsversuch reserviert eine Einheit, die Abschlussprüfung vier und ein Dateizugriff zwei. Auch abgebrochene Anfragen können Einheiten verbrauchen. Die Tageszähler beginnen um 00:00 UTC neu.
- [Kostenlose Löschungen](https://developers.cloudflare.com/r2/pricing/) bleiben möglich. Nach fünf fehlgeschlagenen Versuchen endet der einzelne Bereinigungsauftrag. Die regelmäßige Bereinigung kann liegen gebliebene Dateien später erneut aufgreifen. Bei dauerhaften Fehlern R2-Berechtigungen und Worker-Logs prüfen.
- Alle Zähler gelten pro Workspace. Andere Anwendungen, direkte Bucket-Zugriffe und nachträgliche Kontoänderungen liegen außerhalb dieser Grenzen. Es gibt keine garantierte Kostenobergrenze.

## 2. Lokale Einstellungen

Ab hier alle Befehle im Repository-Stamm mit Node 26 ausführen. Die Datei nur beim ersten Mal anlegen.

```bash
mkdir -p packages/crm-worker/.wrangler
install -m 600 packages/crm-worker/production.env.example packages/crm-worker/.wrangler/production.env
```

Die ignorierte Datei in einem Editor ausfüllen. Den API-Token auf das Zielkonto beschränken. Für die Skripte werden Kontolesezugriff und Bearbeitungsrechte für Workers Scripts, D1, Workers R2 Storage und Queues benötigt. Access wird im Dashboard eingerichtet.

| Einstellung | Wert |
| --- | --- |
| CLOUDFLARE_ACCOUNT_ID | ID des Cloudflare-Kontos |
| CLOUDFLARE_API_TOKEN | API-Token für Provisionierung und Deployment |
| ACCESS_TEAM_DOMAIN | Team-Hostname aus Schritt 2 |
| ACCESS_AUD | 64-stelliger hexadezimaler AUD-Tag |
| ACCESS_OWNER_EMAIL | Dieselbe einzelne E-Mail-Adresse wie in der Allow-Regel |

Die folgenden Werte sind in `production.env.example` vorbelegt. Bei einem Upgrade kannst du die bestehende Datei um einzelne Einstellungen ergänzen. Fehlende Zahlen verwenden die Standardwerte.

| Einstellung | Standardwert | Bedeutung |
| --- | --- | --- |
| `FILE_LIMITS_ENABLED` | `true` | Mit `false` die zusätzlichen Limits deaktivieren |
| `MAX_FILE_SIZE_MB` | 10 | MB pro Datei |
| `MAX_STORAGE_GB` | 5 | GB pro Workspace |
| `MAX_DAILY_UPLOADS` | 100 | Jeweils eigene Tagesgrenze für neue Uploads und Übertragungsversuche |
| `MAX_DAILY_FILE_OPERATIONS` | 10000 | Einheiten für Dateizugriffe pro Tag |

Verwende positive ganze Zahlen und dezimale MB und GB. Die Prüfung von Dateitypen und Berechtigungen, die technischen Uploadgrenzen und die Prüfung des privaten Buckets bleiben aktiv. Das Ausschalten löscht weder Dateien noch bisherige Zähler. Die [Betriebsanleitung](OPERATIONS.md#optional-storage--cost-controls) beschreibt die Berechnung.

## 3. Lokal prüfen

```bash
node .yarn/releases/yarn-4.18.1.cjs install --immutable
node .yarn/releases/yarn-4.18.1.cjs nx build crm-worker
cd packages/crm-worker
npx tsgo -p tsconfig.json --noEmit
npx vitest run --maxWorkers=2 --testTimeout=30000 --hookTimeout=60000 test/auth test/files test/events test/workspace-durable-object.spec.ts
node --test scripts/*.test.mjs
npx wrangler deploy --env production --dry-run --outdir dist
```

## 4. Im Zielkonto bereitstellen

In `packages/crm-worker` bleiben. Erst die Namen in `wrangler.jsonc` prüfen. Die folgenden Befehle verändern das Konto. Das erste Skript erstellt fehlende Ressourcen und übernimmt vorhandene mit gleichem Namen. Es speichert die Konto- und Datenbankzuordnung lokal in `.wrangler/binding.production.json`. Das Deployment erzeugt daraus `wrangler.production.local.jsonc`. Beide Dateien sind von Git ausgeschlossen. Für diese Installation eine leere Datenbank verwenden. Die Skripte legen keine Region fest.

```bash
node --env-file=.wrangler/production.env scripts/provision.mjs production
node --env-file=.wrangler/production.env scripts/deploy.mjs production
```

Das Deployment prüft die Access-Einstellungen, wendet die D1-Migrationen an und lädt Code und Secrets zusammen hoch. Die generierten Schlüssel in `.wrangler/secrets.production.json` verschlüsselt sichern und für erneute Deployments behalten. Lokale Konfiguration und Zugangsdaten weder teilen noch einchecken.

## 5. Funktion prüfen

- In einem privaten Browserfenster die Zieladresse öffnen. Vor dem CRM muss Cloudflare Access erscheinen. Nur deine freigegebene Adresse darf einen Code erhalten.
- Nach dem Code das Profil vervollständigen. Prüfen, ob ein Kontakt nach dem Neuladen erhalten bleibt und die Abmeldung zur Access-Abmeldung führt. [Cloudflare meldet dabei auch andere Access-Anwendungen desselben Teams ab.](https://developers.cloudflare.com/cloudflare-one/access-controls/access-settings/session-management/)
- Ohne gültigen Access-Nachweis dürfen auch `/healthz`, `/client-config`, Dateien und APIs keine Daten ausliefern. Ein CRM-Cookie allein reicht nicht. Auch automatisierte Clients benötigen Access.
- In den Worker-Metriken CPU-Zeit und Fehler 1102 bei der ersten Anmeldung, dem Laden von Datensätzen und Importen prüfen. [Workers Free](https://developers.cloudflare.com/workers/platform/limits/) begrenzt die CPU-Zeit pro HTTP-Aufruf auf 10 ms. Der Worker prüft auch statische Dateien, die damit zum Anfragekontingent zählen.
- Bei 401 Team-Hostname, AUD und die Zuordnung des Hostnamens kontrollieren. Bei 403 die zugelassene E-Mail-Adresse und den gespeicherten Besitzer prüfen. Eine geänderte Adresse erzeugt keinen zweiten Besitzer.

## 6. Optionaler MCP-Zugang für Agenten

Der persönliche Login bleibt aktiv. Für Maschinen prüft der Worker das signierte [Access-Token](https://developers.cloudflare.com/cloudflare-one/access-controls/applications/http-apps/authorization-cookie/application-token/) derselben Anwendung einschließlich Team, AUD und Client-ID. Er lässt nur `POST /mcp` zu, auch mit `?mode=meta`. Der native [MCP-Server](MCP.md) prüft zusätzlich den CRM-API-Key und dessen aktuelle Rolle. Der Service Token ist auf eine Client-ID beschränkt. Der Worker akzeptiert damit jeden gültigen CRM-API-Key dieses Workspace. Dem Agenten nur den vorgesehenen Schlüssel geben.

### Schritt 1 – Service Token erzeugen

Unter **Zero Trust → Access controls → Service credentials → Service Tokens → Create Service Token** einen [Service Token](https://developers.cloudflare.com/cloudflare-one/access-controls/service-credentials/service-tokens/) namens `Twenty MCP` mit begrenzter Laufzeit anlegen. Client-ID und einmalig sichtbares Client Secret im Passwortmanager sichern. Noch keine Access-Regel ändern.

Alle folgenden Befehle in `packages/crm-worker` mit Node 26 ausführen. Die lokale Datei nur einmal anlegen. Sie ist von Git ausgeschlossen und von den Deployment-Daten getrennt.

```bash
mkdir -p -m 700 .wrangler/mcp
test -e .wrangler/mcp/.dev.vars || install -m 600 mcp.env.example .wrangler/mcp/.dev.vars
```

- In `.wrangler/mcp/.dev.vars` die Client-ID einschließlich `.access` als `ACCESS_MCP_CLIENT_ID` und das Secret als `TWENTY_ACCESS_CLIENT_SECRET` eintragen.
- In der bestehenden `.wrangler/production.env` ausschließlich die Zeile `ACCESS_MCP_CLIENT_ID=` mit derselben Client-ID ergänzen. Alle vorhandenen Einträge beibehalten. Das Client Secret und der CRM-Schlüssel bleiben beim Client. Den Cloudflare-Deployment-Token niemals an den Agenten geben.

### Schritt 2 – Worker aktualisieren

Mit vorhandenem Frontend-Build und den bisherigen Produktionssecrets aus Schritt 4 ausführen. Bei einer bestehenden Installation keine erneute Provisionierung starten.

```bash
node --env-file=.wrangler/production.env scripts/deploy.mjs production
```

Das Skript übergibt die Client-ID als Worker-Variable. Ohne diese Einstellung ist der Maschinenzugang deaktiviert. Bei jedem weiteren Deployment dieselbe Datei verwenden. Vor der Freigabe den persönlichen Login im Browser prüfen.

### Schritt 3 – Service Auth an dieselbe Access-Anwendung binden

Unter **Zero Trust → Access controls → Applications** die bestehende Anwendung für den exakten CRM-Host öffnen. Den AUD-Tag mit `ACCESS_AUD` abgleichen. Nur wenn diese Anwendung ausschließlich das CRM schützt, eine zusätzliche Richtlinie anlegen.

- Name `Twenty MCP`, Aktion **Service Auth**, einzige Include-Regel **Service Token** mit genau dem Token aus Schritt 1.
- Die persönliche Allow-Regel und One-time PIN beibehalten. Kein Bypass, kein „Any valid service token“. Die zwei Standardheader für Service Tokens verwenden. `Authorization` bleibt für Twenty reserviert.

Die Access-Regel gilt für den Host. Der Worker begrenzt die Maschinenidentität auf den MCP-Pfad. Bei einem Rollback auf eine ältere Version zuerst die Service-Auth-Regel entfernen.

### Schritt 4 – CRM-Schlüssel zuweisen

Unter **Settings → Developers → API** in Twenty einen befristeten Schlüssel anlegen und eine eigene Rolle zuweisen. Zunächst nur Lesezugriff auf die benötigten Objekte gewähren. Änderungen am Datenmodell und an Layouts erfordern separate Rechte.

### Schritt 5 – Verbindung lesend prüfen

Als Argument nur die eigene Subdomain vor `.workers.dev` angeben. Der Host ergibt sich aus dem Produktionsnamen und dieser Subdomain. Die Zugangsdaten werden an diesen Host gesendet. Das Skript folgt keinen Weiterleitungen.

```bash
node --env-file=.wrangler/mcp/.dev.vars scripts/check-personal-mcp.mjs DEINE-SUBDOMAIN
```

Der Test prüft die MCP-Initialisierung und den Werkzeugkatalog für lesbare CRM-Objekte. Er legt keine Datensätze an. Bei HTTP 302 die Access-Regel und Service-Token-Header prüfen. Bei 401 oder 403 zusätzlich Client-ID, AUD, Deployment und CRM-Schlüssel prüfen. Bei fehlenden Werkzeugen die Objektnamen und Rolle prüfen.

Im Access-Modus sperrt der Worker bei MCP-Aufrufen mit API-Key die Werkzeuge `destroy` und `merge` auch für Systemobjekte. Mit den passenden Rollenrechten kann der Agent Anhänge weiterhin anlegen, mit `delete_one_attachment` in den Papierkorb verschieben und mit `restore_one_attachment` vor Ablauf der Aufbewahrungsfrist wiederherstellen.

### Schritt 6 – Client verbinden

Die MCP-Adresse lautet https://twenty-crm-extended-production.DEINE-SUBDOMAIN.workers.dev/mcp?mode=meta. Die beiden Cloudflare-Header und das Bearer-Token ausschließlich über den privaten Schlüsselspeicher des Clients einbinden. Zuerst den Werkzeugkatalog abrufen. Siehe [MCP.md](MCP.md).

### Zugang sperren

In Twenty den CRM-Schlüssel widerrufen. In Cloudflare den Service Token deaktivieren und die zugehörige Service-Auth-Regel entfernen. Die persönliche Allow-Regel behalten. `ACCESS_MCP_CLIENT_ID` in der Deployment-Datei leeren und erneut deployen. Bei einer späteren Rotation mit neuer Client-ID die Schritte 1 bis 5 wiederholen.
