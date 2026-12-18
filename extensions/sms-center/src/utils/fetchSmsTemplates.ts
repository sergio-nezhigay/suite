import { gadgetApi } from './gadgetApi';

type Templates = {
  id: string;
  smsText: string;
  title: string;
  viberText: string | null;
}[];

export const fetchSmsTemplates = async (): Promise<Templates> => {
  try {
    const result: Templates = await gadgetApi.smsTemplates.findMany({
      first: 250,
      select: { id: true, title: true, smsText: true, viberText: true },
    });
    return result;
  } catch (err) {
    console.error('Failed to fetch smsTemplates:', JSON.stringify(err));
    throw new Error(`Failed to fetch smsTemplates: ${JSON.stringify(err)}`);
  }
};
