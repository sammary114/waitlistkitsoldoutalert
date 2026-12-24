import { useState, useEffect } from "react";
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
  Text,
  TextField,
  Select,
  Checkbox,
  Button,
  Banner,
  Box,
  Divider,
  Badge,
} from "@shopify/polaris";
import { authenticate } from "../shopify.server";

const DEFAULT_SETTINGS = {
  active: true,
  message: "Welcome to our store! Discover our latest collection.",
  ctaText: "Explore",
  linkType: "custom",
  selectedProductHandle: "",
  linkUrl: "/collections/all",
  openInNewTab: false,
  dismissible: true,
  sticky: true,
  bgColor: "#111827",
  textColor: "#ffffff",
  btnBgColor: "#ffffff",
  btnTextColor: "#111827",
  fontSize: "14",
};

const COLOR_PRESETS = [
  {
    name: "Midnight Dark",
    bgColor: "#111827",
    textColor: "#ffffff",
    btnBgColor: "#ffffff",
    btnTextColor: "#111827",
  },
  {
    name: "Urgent Coral",
    bgColor: "#dc2626",
    textColor: "#ffffff",
    btnBgColor: "#fef2f2",
    btnTextColor: "#b91c1c",
  },
  {
    name: "Emerald Forest",
    bgColor: "#065f46",
    textColor: "#ffffff",
    btnBgColor: "#ecfdf5",
    btnTextColor: "#065f46",
  },
  {
    name: "Soft Cream",
    bgColor: "#fef3c7",
    textColor: "#78350f",
    btnBgColor: "#78350f",
    btnTextColor: "#ffffff",
  },
];

const COLOR_FIELDS = [
  { key: "bgColor", label: "Background color" },
  { key: "textColor", label: "Text color" },
  { key: "btnBgColor", label: "Button background" },
  { key: "btnTextColor", label: "Button text color" },
];

export const loader = async ({ request }) => {
  const { admin, session } = await authenticate.admin(request);

  let savedSettings = { ...DEFAULT_SETTINGS };
  let products = [];

  try {
    const response = await admin.graphql(`
      #graphql
      query GetAnnouncementBarData {
        currentAppInstallation {
          id
          metafield(namespace: "announcement_bar", key: "settings") {
            value
          }
        }
        products(first: 25, sortKey: UPDATED_AT, reverse: true) {
          edges {
            node {
              id
              title
              handle
              status
            }
          }
        }
      }
    `);

    const result = await response.json();
    const rawValue =
      result?.data?.currentAppInstallation?.metafield?.value;

    if (rawValue) {
      const parsed = JSON.parse(rawValue);
      savedSettings = { ...DEFAULT_SETTINGS, ...parsed };
    }

    const edges = result?.data?.products?.edges || [];
    products = edges
      .map((edge) => edge.node)
      .filter((p) => p.status === "ACTIVE")
      .map((p) => ({
        label: p.title,
        value: p.handle,
      }));
  } catch (error) {
    console.error("Failed to load announcement bar settings:", error);
  }

  return {
    shop: session.shop,
    settings: savedSettings,
    products,
  };
};

export const action = async ({ request }) => {
  const { admin } = await authenticate.admin(request);

  try {
    const formData = await request.formData();
    const rawSettings = formData.get("settings");
    const parsedSettings = JSON.parse(rawSettings);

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
      return { ok: false, error: "Unable to resolve app installation ID." };
    }

    const mutationRes = await admin.graphql(
      `
      #graphql
      mutation SaveAnnouncementBarSettings($metafields: [MetafieldsSetInput!]!) {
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
              namespace: "announcement_bar",
              key: "settings",
              type: "json",
              value: JSON.stringify(parsedSettings),
            },
          ],
        },
      }
    );

    const mutationData = await mutationRes.json();
    const userErrors =
      mutationData?.data?.metafieldsSet?.userErrors || [];

    if (userErrors.length > 0) {
      return { ok: false, error: userErrors[0].message };
    }

    return { ok: true };
  } catch (error) {
    console.error("Failed to save settings:", error);
    return { ok: false, error: "Failed to save settings. Please try again." };
  }
};

export default function AnnouncementBarAdmin() {
  const { shop, settings, products } = useLoaderData();
  const actionData = useActionData();
  const submit = useSubmit();
  const navigation = useNavigation();

  const isSaving = navigation.state === "submitting";
  const [form, setForm] = useState(settings);
  const [showBanner, setShowBanner] = useState(false);

  useEffect(() => {
    if (actionData) {
      setShowBanner(true);
    }
  }, [actionData]);

  const updateField = (key, value) => {
    setForm((prev) => ({ ...prev, [key]: value }));
  };

  const handleLinkTypeChange = (newType) => {
    if (newType === "none") {
      setForm((prev) => ({
        ...prev,
        linkType: "none",
        linkUrl: "",
      }));
    } else if (newType === "product") {
      const firstHandle =
        form.selectedProductHandle || (products[0]?.value ?? "");
      setForm((prev) => ({
        ...prev,
        linkType: "product",
        selectedProductHandle: firstHandle,
        linkUrl: firstHandle ? `/products/${firstHandle}` : "",
      }));
    } else {
      setForm((prev) => ({
        ...prev,
        linkType: "custom",
        linkUrl: prev.linkUrl || "/collections/all",
      }));
    }
  };

  const handleProductSelect = (handle) => {
    setForm((prev) => ({
      ...prev,
      selectedProductHandle: handle,
      linkUrl: handle ? `/products/${handle}` : "",
    }));
  };

  const applyPreset = (preset) => {
    setForm((prev) => ({
      ...prev,
      bgColor: preset.bgColor,
      textColor: preset.textColor,
      btnBgColor: preset.btnBgColor,
      btnTextColor: preset.btnTextColor,
    }));
  };

  const handleSave = () => {
    setShowBanner(false);
    submit({ settings: JSON.stringify(form) }, { method: "post" });
  };

  const themeEditorUrl = `https://${shop}/admin/themes/current/editor?context=apps`;

  const productOptions = [
    { label: "-- Choose a store product --", value: "" },
    ...products,
  ];

  return (
    <Page
      title="Announcement Bar"
      subtitle="Display a customizable promotional banner across the top of your storefront"
      primaryAction={{
        content: isSaving ? "Saving..." : "Save settings",
        onAction: handleSave,
        loading: isSaving,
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
        {showBanner && actionData?.ok && (
          <Banner
            title="Announcement bar settings saved"
            tone="success"
            onDismiss={() => setShowBanner(false)}
          >
            <p>
              Your changes are live. Make sure the{" "}
              <strong>Announcement Bar</strong> app embed is toggled ON in{" "}
              <a href={themeEditorUrl} target="_blank" rel="noreferrer">
                Theme Editor &rarr; App embeds
              </a>
              .
            </p>
          </Banner>
        )}

        {showBanner && actionData?.ok === false && (
          <Banner
            title="Could not save settings"
            tone="critical"
            onDismiss={() => setShowBanner(false)}
          >
            <p>{actionData.error}</p>
          </Banner>
        )}

        {/* Live Preview Card */}
        <Card>
          <BlockStack gap="300">
            <InlineStack align="space-between" blockAlign="center">
              <Text as="h2" variant="headingMd">
                Live Storefront Preview
              </Text>
              <Badge tone={form.active ? "success" : "subdued"}>
                {form.active ? "Active" : "Disabled"}
              </Badge>
            </InlineStack>

            <Box
              borderWidth="025"
              borderColor="border"
              borderRadius="200"
              overflowX="hidden"
              overflowY="hidden"
            >
              {/* Simulated Bar */}
              <div
                style={{
                  backgroundColor: form.bgColor,
                  color: form.textColor,
                  fontSize: `${form.fontSize}px`,
                  padding: "11px 40px 11px 16px",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  flexWrap: "wrap",
                  gap: "10px",
                  position: "relative",
                  textAlign: "center",
                  opacity: form.active ? 1 : 0.45,
                }}
              >
                <span style={{ fontWeight: 500 }}>
                  {form.message || "Your announcement message appears here"}
                  {form.linkType !== "none" &&
                  form.linkUrl &&
                  !form.ctaText
                    ? " →"
                    : ""}
                </span>

                {form.linkType !== "none" &&
                  form.linkUrl &&
                  form.ctaText && (
                    <span
                      style={{
                        backgroundColor: form.btnBgColor,
                        color: form.btnTextColor,
                        fontSize: "12px",
                        fontWeight: 700,
                        padding: "4px 12px",
                        borderRadius: "999px",
                        lineHeight: 1.3,
                      }}
                    >
                      {form.ctaText}
                    </span>
                  )}

                {form.dismissible && (
                  <span
                    style={{
                      position: "absolute",
                      right: "14px",
                      top: "50%",
                      transform: "translateY(-50%)",
                      opacity: 0.75,
                      fontSize: "18px",
                    }}
                  >
                    &times;
                  </span>
                )}
              </div>

              {/* Simulated Store Header */}
              <div
                style={{
                  background: "#ffffff",
                  padding: "14px 20px",
                  borderTop: "1px solid #e5e7eb",
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  color: "#6b7280",
                  fontSize: "12px",
                }}
              >
                <strong style={{ color: "#111827", fontSize: "14px" }}>
                  YOUR STORE
                </strong>
                <span>Home &nbsp;&nbsp; Catalog &nbsp;&nbsp; Contact</span>
                <span>Cart (0)</span>
              </div>
            </Box>
          </BlockStack>
        </Card>

        <Layout>
          {/* Left Column: Content & Link */}
          <Layout.Section>
            <Card>
              <BlockStack gap="400">
                <Text as="h2" variant="headingMd">
                  Content &amp; Link Settings
                </Text>

                <Checkbox
                  label="Enable Announcement Bar on storefront"
                  checked={form.active}
                  onChange={(val) => updateField("active", val)}
                />

                <TextField
                  label="Announcement text"
                  value={form.message}
                  onChange={(val) => updateField("message", val)}
                  placeholder="e.g. Welcome to our store!"
                  autoComplete="off"
                />

                <Divider />

                <Select
                  label="Call-to-action link destination"
                  options={[
                    { label: "No link (text only)", value: "none" },
                    {
                      label: "Link to a store product",
                      value: "product",
                    },
                    {
                      label: "Custom URL or collection path",
                      value: "custom",
                    },
                  ]}
                  value={form.linkType}
                  onChange={handleLinkTypeChange}
                />

                {form.linkType === "product" && (
                  <Select
                    label="Select product"
                    options={productOptions}
                    value={form.selectedProductHandle}
                    onChange={handleProductSelect}
                    helpText={
                      form.linkUrl
                        ? `Target URL: ${form.linkUrl}`
                        : "Pick an active product from your catalog"
                    }
                  />
                )}

                {form.linkType === "custom" && (
                  <TextField
                    label="Destination URL"
                    value={form.linkUrl}
                    onChange={(val) => updateField("linkUrl", val)}
                    placeholder="/collections/all or https://..."
                    autoComplete="off"
                  />
                )}

                {form.linkType !== "none" && (
                  <>
                    <TextField
                      label="Button label (optional)"
                      value={form.ctaText}
                      onChange={(val) => updateField("ctaText", val)}
                      placeholder="e.g. Explore"
                      helpText="Leave blank to make the entire announcement text clickable."
                      autoComplete="off"
                    />

                    <Checkbox
                      label="Open link in a new tab"
                      checked={form.openInNewTab}
                      onChange={(val) => updateField("openInNewTab", val)}
                    />
                  </>
                )}

                <Divider />

                <BlockStack gap="200">
                  <Checkbox
                    label="Keep bar sticky at the top when scrolling"
                    checked={form.sticky}
                    onChange={(val) => updateField("sticky", val)}
                  />
                  <Checkbox
                    label="Allow visitors to close (dismiss) the bar"
                    checked={form.dismissible}
                    onChange={(val) => updateField("dismissible", val)}
                  />
                </BlockStack>
              </BlockStack>
            </Card>
          </Layout.Section>

          {/* Right Column: Design & Colors */}
          <Layout.Section variant="oneThird">
            <Card>
              <BlockStack gap="400">
                <Text as="h2" variant="headingMd">
                  Design &amp; Colors
                </Text>

                <BlockStack gap="200">
                  <Text as="p" variant="bodySm" tone="subdued">
                    Quick color presets
                  </Text>
                  <InlineStack gap="200" wrap>
                    {COLOR_PRESETS.map((preset) => (
                      <Button
                        key={preset.name}
                        size="slim"
                        onClick={() => applyPreset(preset)}
                      >
                        {preset.name}
                      </Button>
                    ))}
                  </InlineStack>
                </BlockStack>

                <Divider />

                <BlockStack gap="300">
                  {COLOR_FIELDS.map(({ key, label }) => (
                    <div
                      key={key}
                      style={{
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "space-between",
                        gap: "12px",
                      }}
                    >
                      <Text as="span" variant="bodyMd">
                        {label}
                      </Text>
                      <div
                        style={{
                          display: "flex",
                          alignItems: "center",
                          gap: "10px",
                          width: "112px",
                          flexShrink: 0,
                        }}
                      >
                        <input
                          type="color"
                          value={form[key]}
                          onChange={(e) => updateField(key, e.target.value)}
                          style={{
                            width: "32px",
                            height: "32px",
                            border: "1px solid #d1d5db",
                            borderRadius: "6px",
                            cursor: "pointer",
                            padding: "2px",
                            backgroundColor: "#ffffff",
                            flexShrink: 0,
                          }}
                        />
                        <span
                          style={{
                            fontFamily:
                              "ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace",
                            fontSize: "13px",
                            color: "#6b7280",
                            textTransform: "lowercase",
                          }}
                        >
                          {form[key]}
                        </span>
                      </div>
                    </div>
                  ))}
                </BlockStack>

                <Select
                  label="Font size"
                  options={[
                    { label: "12px (Compact)", value: "12" },
                    { label: "13px (Small)", value: "13" },
                    { label: "14px (Default)", value: "14" },
                    { label: "15px (Medium)", value: "15" },
                    { label: "16px (Large)", value: "16" },
                  ]}
                  value={form.fontSize}
                  onChange={(val) => updateField("fontSize", val)}
                />
              </BlockStack>
            </Card>
          </Layout.Section>
        </Layout>
      </BlockStack>
    </Page>
  );
}
