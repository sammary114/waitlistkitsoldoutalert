import { useState, useEffect, useMemo } from "react";
import {
  useLoaderData,
  useActionData,
  useSubmit,
  useNavigation,
} from "react-router";
import {
  Page,
  Layout,
  Card,
  BlockStack,
  InlineStack,
  InlineGrid,
  Text,
  TextField,
  Checkbox,
  Button,
  Banner,
  Box,
  Divider,
  Badge,
  DataTable,
  Tabs,
  EmptyState,
} from "@shopify/polaris";
import db from "../db.server";
import { authenticate } from "../shopify.server";

const DEFAULT_SETTINGS = {
  active: true,
  buttonLabel: "Notify Me",
  modalTitle: "Back in Stock Alert",
  modalSubtitle:
    "Leave your email or phone number and we will notify you as soon as this item is restocked.",
  submitLabel: "Notify Me",
  successMessage: "Got it! We'll notify you as soon as it's back in stock.",
  collectPhone: true,
  buttonBgColor: "#111827",
  buttonTextColor: "#ffffff",
};

function formatDate(dateString) {
  if (!dateString) return "—";
  try {
    return new Intl.DateTimeFormat("en-US", {
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    }).format(new Date(dateString));
  } catch {
    return String(dateString);
  }
}

function escapeCsvCell(value) {
  const str = String(value ?? "");
  if (/[",\n\r]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export const loader = async ({ request }) => {
  const { admin, session } = await authenticate.admin(request);
  const shop = session.shop;

  let savedSettings = { ...DEFAULT_SETTINGS };
  let entries = [];
  let dbError = null;

  try {
    const response = await admin.graphql(`
      #graphql
      query GetWaitlistSettings {
        currentAppInstallation {
          id
          metafield(namespace: "waitlistkit", key: "settings") {
            value
          }
        }
      }
    `);
    const result = await response.json();
    const rawValue = result?.data?.currentAppInstallation?.metafield?.value;
    if (rawValue) {
      savedSettings = { ...DEFAULT_SETTINGS, ...JSON.parse(rawValue) };
    }
  } catch (error) {
    console.error("Failed to load waitlist settings metafield:", error);
  }

  try {
    const rows = await db.waitlistEntry.findMany({
      where: { shop },
      orderBy: { createdAt: "desc" },
      take: 500,
    });
    entries = rows.map((row) => ({
      ...row,
      createdAt: row.createdAt.toISOString(),
    }));
  } catch (error) {
    console.error("Failed to query waitlist entries:", error);
    dbError = "Database table is not ready yet. Run prisma db push to initialize.";
  }

  return {
    shop,
    settings: savedSettings,
    entries,
    dbError,
  };
};

export const action = async ({ request }) => {
  const { admin, session } = await authenticate.admin(request);
  const shop = session.shop;

  const formData = await request.formData();
  const intent = String(formData.get("intent") || "");

  if (intent === "save_settings") {
    try {
      const rawSettings = String(formData.get("settings") || "{}");
      const parsedSettings = { ...DEFAULT_SETTINGS, ...JSON.parse(rawSettings) };

      const installRes = await admin.graphql(`
        #graphql
        query GetAppInstallationId {
          currentAppInstallation {
            id
          }
        }
      `);
      const installData = await installRes.json();
      const ownerId = installData?.data?.currentAppInstallation?.id;

      if (!ownerId) {
        return {
          ok: false,
          intent,
          error: "Unable to resolve app installation ID.",
        };
      }

      const mutationRes = await admin.graphql(
        `
        #graphql
        mutation SaveWaitlistSettings($metafields: [MetafieldsSetInput!]!) {
          metafieldsSet(metafields: $metafields) {
            metafields {
              id
              namespace
              key
            }
            userErrors {
              field
              message
            }
          }
        }
      `,
        {
          variables: {
            metafields: [
              {
                ownerId,
                namespace: "waitlistkit",
                key: "settings",
                type: "json",
                value: JSON.stringify(parsedSettings),
              },
            ],
          },
        }
      );

      const mutationData = await mutationRes.json();
      const userErrors = mutationData?.data?.metafieldsSet?.userErrors || [];

      if (userErrors.length > 0) {
        return { ok: false, intent, error: userErrors[0].message };
      }

      return { ok: true, intent, message: "Widget settings saved." };
    } catch (error) {
      console.error("Failed to save waitlist settings:", error);
      return {
        ok: false,
        intent,
        error: "Failed to save widget settings. Please try again.",
      };
    }
  }

  if (intent === "mark_notified" || intent === "mark_waiting") {
    const id = String(formData.get("id") || "");
    const nextStatus = intent === "mark_notified" ? "NOTIFIED" : "WAITING";
    try {
      await db.waitlistEntry.updateMany({
        where: { id, shop },
        data: { status: nextStatus },
      });
      return {
        ok: true,
        intent,
        message:
          nextStatus === "NOTIFIED"
            ? "Marked as notified."
            : "Moved back to waiting.",
      };
    } catch (error) {
      console.error("Failed to update status:", error);
      return { ok: false, intent, error: "Could not update entry status." };
    }
  }

  if (intent === "delete_entry") {
    const id = String(formData.get("id") || "");
    try {
      await db.waitlistEntry.deleteMany({
        where: { id, shop },
      });
      return { ok: true, intent, message: "Registration deleted." };
    } catch (error) {
      console.error("Failed to delete entry:", error);
      return { ok: false, intent, error: "Could not delete registration." };
    }
  }

  return { ok: false, intent, error: "Unknown action." };
};

export default function WaitlistDashboard() {
  const { shop, settings, entries, dbError } = useLoaderData();
  const actionData = useActionData();
  const submit = useSubmit();
  const navigation = useNavigation();

  const isSubmitting = navigation.state === "submitting";
  const [selectedTab, setSelectedTab] = useState(0);
  const [searchQuery, setSearchQuery] = useState("");
  const [form, setForm] = useState(settings);
  const [showBanner, setShowBanner] = useState(false);

  useEffect(() => {
    if (actionData) {
      setShowBanner(true);
    }
  }, [actionData]);

  const themeEditorUrl = `https://${shop}/admin/themes/current/editor?context=apps`;

  const leaderboard = useMemo(() => {
    const groups = new Map();
    for (const entry of entries) {
      const key = entry.variantId || `${entry.productId}:${entry.variantTitle}`;
      if (!groups.has(key)) {
        groups.set(key, {
          key,
          productTitle: entry.productTitle,
          variantTitle: entry.variantTitle,
          sku: entry.sku || "—",
          waitingCount: 0,
          totalCount: 0,
          lastRequested: entry.createdAt,
        });
      }
      const item = groups.get(key);
      item.totalCount += 1;
      if (entry.status === "WAITING") {
        item.waitingCount += 1;
      }
      if (new Date(entry.createdAt) > new Date(item.lastRequested)) {
        item.lastRequested = entry.createdAt;
      }
    }
    return Array.from(groups.values()).sort((a, b) => {
      if (b.waitingCount !== a.waitingCount) {
        return b.waitingCount - a.waitingCount;
      }
      if (b.totalCount !== a.totalCount) {
        return b.totalCount - a.totalCount;
      }
      return new Date(b.lastRequested) - new Date(a.lastRequested);
    });
  }, [entries]);

  const filteredEntries = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return entries;
    return entries.filter((entry) =>
      [
        entry.productTitle,
        entry.variantTitle,
        entry.sku,
        entry.email,
        entry.phone,
        entry.status,
      ]
        .filter(Boolean)
        .some((field) => String(field).toLowerCase().includes(q))
    );
  }, [entries, searchQuery]);

  const waitingTotal = useMemo(
    () => entries.filter((e) => e.status === "WAITING").length,
    [entries]
  );

  const topVariant = leaderboard[0] || null;

  const handleSaveSettings = () => {
    setShowBanner(false);
    submit(
      { intent: "save_settings", settings: JSON.stringify(form) },
      { method: "post" }
    );
  };

  const handleStatusToggle = (entry) => {
    setShowBanner(false);
    submit(
      {
        intent: entry.status === "WAITING" ? "mark_notified" : "mark_waiting",
        id: entry.id,
      },
      { method: "post" }
    );
  };

  const handleDelete = (id) => {
    setShowBanner(false);
    submit({ intent: "delete_entry", id }, { method: "post" });
  };

  const handleExportCsv = () => {
    const headers = [
      "Product",
      "Variant",
      "SKU",
      "Email",
      "Phone",
      "Status",
      "Requested At",
    ];
    const rows = entries.map((e) => [
      e.productTitle,
      e.variantTitle,
      e.sku || "",
      e.email || "",
      e.phone || "",
      e.status,
      e.createdAt,
    ]);
    const csv = [headers, ...rows]
      .map((row) => row.map(escapeCsvCell).join(","))
      .join("\n");

    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `waitlist-${shop.replace(".myshopify.com", "")}.csv`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  const tabs = [
    { id: "overview", content: "Demand Leaderboard & Records" },
    { id: "settings", content: "Widget Settings" },
  ];

  const leaderboardRows = leaderboard.map((item, idx) => [
    `#${idx + 1}`,
    item.productTitle,
    item.variantTitle === "Default Title" ? "Default" : item.variantTitle,
    item.sku,
    <Badge key={`w-${item.key}`} tone={item.waitingCount > 0 ? "attention" : "subdued"}>
      {item.waitingCount}
    </Badge>,
    item.totalCount,
    formatDate(item.lastRequested),
  ]);

  const requestRows = filteredEntries.map((entry) => [
    <BlockStack key={`p-${entry.id}`} gap="050">
      <Text as="span" variant="bodyMd" fontWeight="medium">
        {entry.productTitle}
      </Text>
      <Text as="span" variant="bodySm" tone="subdued">
        {entry.variantTitle === "Default Title" ? "Default" : entry.variantTitle}
        {entry.sku ? ` · ${entry.sku}` : ""}
      </Text>
    </BlockStack>,
    <BlockStack key={`c-${entry.id}`} gap="050">
      {entry.email && (
        <Text as="span" variant="bodyMd">
          {entry.email}
        </Text>
      )}
      {entry.phone && (
        <Text as="span" variant="bodySm" tone="subdued">
          {entry.phone}
        </Text>
      )}
    </BlockStack>,
    <Badge
      key={`s-${entry.id}`}
      tone={entry.status === "WAITING" ? "warning" : "success"}
    >
      {entry.status === "WAITING" ? "Waiting" : "Notified"}
    </Badge>,
    formatDate(entry.createdAt),
    <InlineStack key={`a-${entry.id}`} gap="200">
      <Button
        size="slim"
        onClick={() => handleStatusToggle(entry)}
        disabled={isSubmitting}
      >
        {entry.status === "WAITING" ? "Mark notified" : "Reopen"}
      </Button>
      <Button
        size="slim"
        tone="critical"
        variant="plain"
        onClick={() => handleDelete(entry.id)}
        disabled={isSubmitting}
      >
        Delete
      </Button>
    </InlineStack>,
  ]);

  return (
    <Page
      title="Back-in-Stock Waitlist"
      subtitle="Capture shopper demand on out-of-stock variants and prioritize restocks"
      primaryAction={{
        content: "Export CSV",
        onAction: handleExportCsv,
        disabled: entries.length === 0,
      }}
      secondaryActions={[
        {
          content: "Enable in Theme Editor",
          url: themeEditorUrl,
          external: true,
        },
      ]}
    >
      <BlockStack gap="500">
        {dbError && (
          <Banner title="Database setup needed" tone="critical">
            <p>{dbError}</p>
          </Banner>
        )}

        {showBanner && actionData?.ok && (
          <Banner
            title={actionData.message || "Saved"}
            tone="success"
            onDismiss={() => setShowBanner(false)}
          />
        )}

        {showBanner && actionData?.ok === false && (
          <Banner
            title="Action failed"
            tone="critical"
            onDismiss={() => setShowBanner(false)}
          >
            <p>{actionData.error}</p>
          </Banner>
        )}

        {/* KPI Cards */}
        <InlineGrid columns={{ xs: 1, sm: 2, md: 4 }} gap="400">
          <Card>
            <BlockStack gap="100">
              <Text as="p" variant="bodySm" tone="subdued">
                Waiting requests
              </Text>
              <Text as="p" variant="headingLg">
                {waitingTotal}
              </Text>
            </BlockStack>
          </Card>
          <Card>
            <BlockStack gap="100">
              <Text as="p" variant="bodySm" tone="subdued">
                Total registrations
              </Text>
              <Text as="p" variant="headingLg">
                {entries.length}
              </Text>
            </BlockStack>
          </Card>
          <Card>
            <BlockStack gap="100">
              <Text as="p" variant="bodySm" tone="subdued">
                Variants requested
              </Text>
              <Text as="p" variant="headingLg">
                {leaderboard.length}
              </Text>
            </BlockStack>
          </Card>
          <Card>
            <BlockStack gap="100">
              <Text as="p" variant="bodySm" tone="subdued">
                Top demand variant
              </Text>
              <Text as="p" variant="headingSm" truncate>
                {topVariant
                  ? `${topVariant.productTitle} (${topVariant.variantTitle === "Default Title" ? "Default" : topVariant.variantTitle})`
                  : "No requests yet"}
              </Text>
              {topVariant && (
                <Text as="p" variant="bodySm" tone="subdued">
                  {topVariant.waitingCount} waiting · {topVariant.totalCount} total
                </Text>
              )}
            </BlockStack>
          </Card>
        </InlineGrid>

        <Tabs tabs={tabs} selected={selectedTab} onSelect={setSelectedTab}>
          <Box paddingBlockStart="400">
            {selectedTab === 0 ? (
              <BlockStack gap="500">
                <Banner tone="info" title="Quick storefront setup">
                  <p>
                    Open{" "}
                    <a href={themeEditorUrl} target="_blank" rel="noreferrer">
                      Theme Editor &rarr; App embeds
                    </a>{" "}
                    and toggle on <strong>Waitlist Notify Me</strong>. The button
                    automatically appears only when a shopper selects an
                    out-of-stock variant (inventory = 0).
                  </p>
                </Banner>

                {/* Out-of-stock Demand Leaderboard */}
                <Card>
                  <BlockStack gap="300">
                    <InlineStack align="space-between" blockAlign="center">
                      <BlockStack gap="050">
                        <Text as="h2" variant="headingMd">
                          Out-of-Stock Demand Leaderboard
                        </Text>
                        <Text as="p" variant="bodySm" tone="subdued">
                          Ranked by waiting shoppers so you know which size or
                          color to restock first.
                        </Text>
                      </BlockStack>
                      <Badge tone={form.active ? "success" : "subdued"}>
                        {form.active ? "Widget Active" : "Widget Paused"}
                      </Badge>
                    </InlineStack>

                    {leaderboard.length === 0 ? (
                      <EmptyState
                        heading="No restock demand yet"
                        image=""
                      >
                        <p>
                          Once shoppers submit the &ldquo;Notify Me&rdquo; form on
                          an out-of-stock variant, the highest-demand sizes and
                          colors will appear here.
                        </p>
                      </EmptyState>
                    ) : (
                      <DataTable
                        columnContentTypes={[
                          "text",
                          "text",
                          "text",
                          "text",
                          "text",
                          "numeric",
                          "text",
                        ]}
                        headings={[
                          "Rank",
                          "Product",
                          "Variant",
                          "SKU",
                          "Waiting",
                          "Total",
                          "Last Requested",
                        ]}
                        rows={leaderboardRows}
                      />
                    )}
                  </BlockStack>
                </Card>

                {/* Individual Registrations */}
                <Card>
                  <BlockStack gap="300">
                    <InlineStack align="space-between" blockAlign="center" gap="300">
                      <Text as="h2" variant="headingMd">
                        Registration Records
                      </Text>
                      <div style={{ minWidth: "240px" }}>
                        <TextField
                          label="Search registrations"
                          labelHidden
                          placeholder="Search product, variant, email, phone..."
                          value={searchQuery}
                          onChange={setSearchQuery}
                          clearButton
                          onClearButtonClick={() => setSearchQuery("")}
                          autoComplete="off"
                        />
                      </div>
                    </InlineStack>

                    {filteredEntries.length === 0 ? (
                      <Box padding="400">
                        <Text as="p" tone="subdued" alignment="center">
                          {entries.length === 0
                            ? "No registrations recorded yet."
                            : "No registrations match your search."}
                        </Text>
                      </Box>
                    ) : (
                      <DataTable
                        columnContentTypes={[
                          "text",
                          "text",
                          "text",
                          "text",
                          "text",
                        ]}
                        headings={[
                          "Item",
                          "Contact",
                          "Status",
                          "Requested",
                          "Actions",
                        ]}
                        rows={requestRows}
                      />
                    )}
                  </BlockStack>
                </Card>
              </BlockStack>
            ) : (
              <Layout>
                <Layout.Section>
                  <Card>
                    <BlockStack gap="400">
                      <InlineStack align="space-between" blockAlign="center">
                        <Text as="h2" variant="headingMd">
                          Widget Display &amp; Copy
                        </Text>
                        <Button
                          variant="primary"
                          onClick={handleSaveSettings}
                          loading={isSubmitting}
                        >
                          Save settings
                        </Button>
                      </InlineStack>

                      <Checkbox
                        label="Enable Notify Me button on out-of-stock variants"
                        checked={form.active}
                        onChange={(val) =>
                          setForm((prev) => ({ ...prev, active: val }))
                        }
                      />

                      <TextField
                        label="Trigger button label"
                        value={form.buttonLabel}
                        onChange={(val) =>
                          setForm((prev) => ({ ...prev, buttonLabel: val }))
                        }
                        autoComplete="off"
                      />

                      <Divider />

                      <TextField
                        label="Popup modal title"
                        value={form.modalTitle}
                        onChange={(val) =>
                          setForm((prev) => ({ ...prev, modalTitle: val }))
                        }
                        autoComplete="off"
                      />

                      <TextField
                        label="Popup modal description"
                        value={form.modalSubtitle}
                        onChange={(val) =>
                          setForm((prev) => ({ ...prev, modalSubtitle: val }))
                        }
                        multiline={2}
                        autoComplete="off"
                      />

                      <TextField
                        label="Submit button label"
                        value={form.submitLabel}
                        onChange={(val) =>
                          setForm((prev) => ({ ...prev, submitLabel: val }))
                        }
                        autoComplete="off"
                      />

                      <TextField
                        label="Confirmation message"
                        value={form.successMessage}
                        onChange={(val) =>
                          setForm((prev) => ({ ...prev, successMessage: val }))
                        }
                        autoComplete="off"
                      />

                      <Checkbox
                        label="Allow shoppers to leave a phone number (in addition to email)"
                        checked={form.collectPhone}
                        onChange={(val) =>
                          setForm((prev) => ({ ...prev, collectPhone: val }))
                        }
                      />

                      <Divider />

                      <InlineStack gap="600" wrap>
                        <div style={{ display: "flex", alignItems: "center", gap: "10px" }}>
                          <Text as="span" variant="bodyMd">
                            Button background
                          </Text>
                          <input
                            type="color"
                            value={form.buttonBgColor}
                            onChange={(e) =>
                              setForm((prev) => ({
                                ...prev,
                                buttonBgColor: e.target.value,
                              }))
                            }
                            style={{
                              width: "34px",
                              height: "34px",
                              border: "1px solid #d1d5db",
                              borderRadius: "6px",
                              cursor: "pointer",
                              padding: "2px",
                            }}
                          />
                        </div>
                        <div style={{ display: "flex", alignItems: "center", gap: "10px" }}>
                          <Text as="span" variant="bodyMd">
                            Button text
                          </Text>
                          <input
                            type="color"
                            value={form.buttonTextColor}
                            onChange={(e) =>
                              setForm((prev) => ({
                                ...prev,
                                buttonTextColor: e.target.value,
                              }))
                            }
                            style={{
                              width: "34px",
                              height: "34px",
                              border: "1px solid #d1d5db",
                              borderRadius: "6px",
                              cursor: "pointer",
                              padding: "2px",
                            }}
                          />
                        </div>
                      </InlineStack>
                    </BlockStack>
                  </Card>
                </Layout.Section>

                <Layout.Section variant="oneThird">
                  <Card>
                    <BlockStack gap="300">
                      <Text as="h2" variant="headingMd">
                        Storefront Preview
                      </Text>
                      <Box
                        padding="400"
                        borderWidth="025"
                        borderColor="border"
                        borderRadius="200"
                        background="bg-surface-secondary"
                      >
                        <BlockStack gap="300">
                          <Text as="p" variant="bodySm" tone="subdued">
                            When a shopper selects a sold-out variant:
                          </Text>
                          <button
                            type="button"
                            style={{
                              width: "100%",
                              padding: "12px 16px",
                              backgroundColor: form.buttonBgColor,
                              color: form.buttonTextColor,
                              border: "none",
                              borderRadius: "8px",
                              fontWeight: 600,
                              fontSize: "14px",
                              cursor: "default",
                              opacity: form.active ? 1 : 0.45,
                            }}
                          >
                            {form.buttonLabel || "Notify Me"}
                          </button>
                          <Divider />
                          <BlockStack gap="150">
                            <Text as="p" variant="headingSm">
                              {form.modalTitle || "Back in Stock Alert"}
                            </Text>
                            <Text as="p" variant="bodySm" tone="subdued">
                              {form.modalSubtitle}
                            </Text>
                          </BlockStack>
                        </BlockStack>
                      </Box>
                    </BlockStack>
                  </Card>
                </Layout.Section>
              </Layout>
            )}
          </Box>
        </Tabs>
      </BlockStack>
    </Page>
  );
}
