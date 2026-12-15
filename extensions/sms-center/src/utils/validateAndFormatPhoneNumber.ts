import { normalisePhone } from '../../../shared/phone';

// 380XXXXXXXXX for the SMS API; throws when the number is not Ukrainian
export default function validateAndFormatPhoneNumber(phone: string): string {
  const formatted = normalisePhone(phone);
  if (formatted) return formatted;
  throw new Error(
    `Invalid phone number: ${phone}. Must be in the format 380XXXXXXXXX.`
  );
}
