/** PC スタジオの「といあわせ・ようぼう」（v0.112.0）。一覧の中身は、アプリと同じ InquiryList */
import { InquiryList } from '../home/InquiryList';
import { api } from './api';

const INQUIRIES = { list: (before?: number) => api.cloudInquiries(before), done: (id: string) => api.cloudInquiryDone(id) };

export function InquiryPanel() {
  return (
    <section data-testid="inquiry-admin">
      <h2>といあわせ・ようぼう</h2>
      <InquiryList api={INQUIRIES} />
    </section>
  );
}
