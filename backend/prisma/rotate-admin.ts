import * as crypto from 'crypto';
import * as argon2 from 'argon2';
import { PrismaClient } from '@prisma/client';
import * as fs from 'fs';

async function rotateCredentials() {
  const prisma = new PrismaClient();
  const newSecretPassword = 'Sec!' + crypto.randomBytes(18).toString('base64url');
  const passwordHash = await argon2.hash(newSecretPassword);

  // Update in DB and revoke refresh token
  await prisma.user.updateMany({
    where: { role: 'SUPER_ADMIN' },
    data: {
      passwordHash: passwordHash,
      refreshTokenHash: null,
    },
  });

  // Store password locally in backend/.env securely without echoing to stdout
  const envPath = '.env';
  let envContent = fs.readFileSync(envPath, 'utf8');
  envContent = envContent.replace(/SUPER_ADMIN_PASSWORD=.*/, `SUPER_ADMIN_PASSWORD="${newSecretPassword}"`);
  fs.writeFileSync(envPath, envContent);

  console.log('[Security] Super Admin password rotated successfully in PostgreSQL and updated in backend/.env.');
  console.log('[Security] All existing Super Admin sessions and refresh tokens have been revoked.');
  await prisma.$disconnect();
}

rotateCredentials().catch((err) => {
  console.error(err);
  process.exit(1);
});
