interface ShellProps {
  version: string;
}

export function Shell({ version }: ShellProps) {
  return (
    <header class="top-bar">
      <h1 class="top-bar__title">A Call for North Africa</h1>
      <span class="top-bar__version" data-testid="build-version">
        {version}
      </span>
    </header>
  );
}
