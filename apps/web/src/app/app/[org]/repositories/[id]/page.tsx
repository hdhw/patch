import { RepoPage } from '@/components/repo';

export const metadata = { title: 'Repository' };
export default async function Page({ params }: { params: Promise<{ id: string }> }) { return <RepoPage id={(await params).id} />; }
