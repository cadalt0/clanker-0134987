'use client';
export default function Error({ error, reset }: { error: Error; reset: () => void }) {
  return <div className="py-24 text-center"><h1 className="text-xl font-semibold">Something went wrong</h1><p className="mx-auto mt-2 max-w-lg break-words text-[13px] text-muted">{error.message}</p><button onClick={reset} className="mt-4 rounded-lg border border-border px-4 py-2 text-sm">Try again</button></div>;
}
