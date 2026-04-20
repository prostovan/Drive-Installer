import pg from "pg";
import bcrypt from "bcryptjs";

const { Client } = pg;

async function main() {
  const client = new Client({ connectionString: process.env.DATABASE_URL });
  await client.connect();

  const newPassword = "durov";
  const hash = await bcrypt.hash(newPassword, 10);

  await client.query(
    "UPDATE users SET password_hash = $1 WHERE username = 'durov'",
    [hash]
  );
  console.log("✅ Password for 'durov' reset to 'durov'");

  // Also reset password for 'uzbek' user
  const hash2 = await bcrypt.hash("uzbek", 10);
  await client.query(
    "UPDATE users SET password_hash = $1 WHERE username = 'uzbek'",
    [hash2]
  );
  console.log("✅ Password for 'uzbek' reset to 'uzbek'");

  await client.end();
}

main().catch(console.error);
