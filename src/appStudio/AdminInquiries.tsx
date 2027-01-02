/** 届いた「といあわせ・ようぼう」（管理者だけ。v0.113.0）。「チケット」の「ぶんせき」の横から開く。絞りこみは、サーバーが確かめる */
import { useMemo } from 'react';
import { CloseX } from '../components/CloseX';
import type { CloudSession } from '../cloud/session';
import { InquiryList } from '../home/InquiryList';
import './adminStats.css';

export function AdminInquiries({ session, onClose }: { session: CloudSession; onClose: () => void }) {
  const api = useMemo(() => ({ list: (before?: number) => session.backend.adminInquiries(before), done: (id: string) => session.backend.adminInquiryDone(id) }), [session]);
  return (
    <div className="shop-overlay stats-overlay" data-testid="admin-inquiries">
      <div className="studio-panel stats-panel admin-inquiries">
        <CloseX onClick={onClose} testId="admin-inquiries-close" />
        <h2>💬 といあわせ・ようぼう</h2>
        <InquiryList api={api} auto />
      </div>
    </div>
  );
}
