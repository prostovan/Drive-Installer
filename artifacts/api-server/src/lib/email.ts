import { Resend } from "resend";

let resend: Resend | null = null;

function getResend(): Resend | null {
  if (!process.env.RESEND_API_KEY) return null;
  if (!resend) resend = new Resend(process.env.RESEND_API_KEY);
  return resend;
}

// Resend предоставляет тестовый домен onboarding@resend.dev для тестов
// (письма идут только на ваш зарегистрированный в Resend email)
// Если настроен свой домен — укажите RESEND_FROM_EMAIL в секретах
const FROM_EMAIL = process.env.RESEND_FROM_EMAIL || "Connect <onboarding@resend.dev>";

export async function sendEmailCode(email: string, code: string): Promise<void> {
  const client = getResend();

  if (!client) {
    // Нет ключа — просто выводим код в консоль (режим разработки без email)
    console.log(`[EMAIL] Нет RESEND_API_KEY — код для ${email}: ${code}`);
    return;
  }

  const { error } = await client.emails.send({
    from: FROM_EMAIL,
    to: email,
    subject: `${code} — код подтверждения Connect`,
    html: `
      <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; max-width: 480px; margin: 0 auto; padding: 40px 20px; background: #fff;">
        <div style="text-align: center; margin-bottom: 32px;">
          <div style="display: inline-flex; align-items: center; justify-content: center; width: 64px; height: 64px; background: linear-gradient(135deg, #2B7FFF, #1a6aef); border-radius: 18px; margin-bottom: 16px;">
            <span style="font-size: 28px;">💬</span>
          </div>
          <h1 style="margin: 0; font-size: 24px; font-weight: 700; color: #111; letter-spacing: -0.5px;">Connect</h1>
        </div>
        <div style="background: #F7F9FC; border-radius: 16px; padding: 36px 32px; text-align: center; border: 1px solid #E8EDF5;">
          <p style="margin: 0 0 12px; font-size: 15px; color: #666; font-weight: 500;">Ваш код подтверждения</p>
          <div style="font-size: 52px; font-weight: 800; letter-spacing: 12px; color: #111; margin: 16px 0; font-variant-numeric: tabular-nums;">${code}</div>
          <p style="margin: 0; font-size: 13px; color: #999; line-height: 1.5;">Код действует <strong>10 минут</strong><br>Не передавайте его никому</p>
        </div>
        <p style="text-align: center; font-size: 12px; color: #bbb; margin-top: 28px; line-height: 1.6;">
          Если вы не регистрировались в Connect — просто проигнорируйте это письмо.<br>
          Ваши данные в безопасности.
        </p>
      </div>
    `,
  });

  if (error) {
    console.error("[EMAIL] Ошибка отправки:", JSON.stringify(error));
    // Если ошибка домена — выводим код в консоль как fallback
    const errMsg = JSON.stringify(error);
    if (errMsg.includes("domain") || errMsg.includes("not verified") || errMsg.includes("testing")) {
      console.log(`[EMAIL FALLBACK] Код для ${email}: ${code}`);
      return; // Не кидаем ошибку — позволяем пройти (в dev-режиме)
    }
    throw new Error("Не удалось отправить письмо. Проверьте email и попробуйте снова.");
  }
}

export function generateCode(): string {
  return String(Math.floor(100000 + Math.random() * 900000));
}
