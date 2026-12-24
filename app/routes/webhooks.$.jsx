import { authenticate } from "../shopify.server";
import db from "../db.server";

export const action = async ({ request }) => {
  // authenticate.webhook 会自动校验 HMAC 签名：
  // 签名无效时自动抛出 401 Unauthorized Response；签名有效时解析出 topic 和 shop
  const { shop, topic, payload } = await authenticate.webhook(request);

  console.log(`Received ${topic} webhook for ${shop}`);

  switch (topic) {
    case "APP_UNINSTALLED":
    case "SHOP_REDACT":
      if (shop) {
        await db.waitlistEntry.deleteMany({ where: { shop } });
        await db.session.deleteMany({ where: { shop } });
      }
      break;
    case "CUSTOMERS_DATA_REQUEST":
      if (shop && payload?.customer?.email) {
        const count = await db.waitlistEntry.count({
          where: { shop, email: payload.customer.email.toLowerCase() },
        });
        console.log(`GDPR data request for ${shop}: ${count} waitlist entries found`);
      }
      break;
    case "CUSTOMERS_REDACT":
      if (shop && payload?.customer) {
        const orConditions = [];
        if (payload.customer.email) {
          orConditions.push({ email: payload.customer.email.toLowerCase() });
        }
        if (payload.customer.phone) {
          orConditions.push({ phone: payload.customer.phone });
        }
        if (orConditions.length > 0) {
          await db.waitlistEntry.deleteMany({
            where: { shop, OR: orConditions },
          });
        }
      }
      break;
    default:
      break;
  }

  return new Response("OK", { status: 200 });
};