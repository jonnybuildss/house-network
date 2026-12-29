import { AppFrame } from '@/components/shell/app-shell';

export default function AppLayout({ children }: { children: React.ReactNode }) {
  return <AppFrame>{children}</AppFrame>;
}
