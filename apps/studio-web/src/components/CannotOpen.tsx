export function CannotOpen({ error }: { error: unknown }) {
  return (
    <main className="cannot-open" role="alert">
      <h1>Your projects could not be opened</h1>
      <p>Nothing has been changed or deleted. The browser reported:</p>
      <p className="key">{error instanceof Error ? error.message : String(error)}</p>
      <button type="button" onClick={() => location.reload()}>
        Try again
      </button>
    </main>
  );
}
