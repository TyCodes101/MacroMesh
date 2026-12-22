'use client';

export function RouteErrorState({
  title,
  description,
  onRetry,
}: {
  title: string;
  description: string;
  onRetry: () => void;
}) {
  return (
    <section className="app-page app-screen py-6">
      <h1 className="mm-title">{title}</h1>
      <p className="mt-2 leading-6 mm-secondary">{description}</p>
      <button type="button" onClick={onRetry} className="app-button-primary mt-5 inline-flex items-center px-5 font-semibold">
        Try again
      </button>
    </section>
  );
}
