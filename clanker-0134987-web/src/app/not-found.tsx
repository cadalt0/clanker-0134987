import Link from 'next/link';
export default function NotFound() {
  return <div className="py-24 text-center"><h1 className="text-xl font-semibold">Not found</h1><p className="mt-2 text-muted">This page or pool does not exist.</p><Link href="/" className="mt-4 inline-block underline">Back to overview</Link></div>;
}
