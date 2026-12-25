/** Limits that a player must know before the game starts. Design sections 12.6 and 12.7. */

export function HonourNotice() {
  return (
    <aside class="note">
      <h2>Play on your honour</h2>
      <p>
        Each browser holds the full game, because each browser computes the result. The screen shows
        only what your side knows. A player who changes the app can read the enemy side. CFNA cannot
        stop this. It is the same with a board game by mail.
      </p>
    </aside>
  );
}

export function ReseatNotice() {
  return (
    <aside class="note">
      <h2>A game with 2 seats</h2>
      <p>
        When a player loses the key of a seat, the other player alone can give that seat to a new
        key. Without this rule, a lost device ends the game. The rule also permits a dishonest
        player to take the other seat. Each player sees the message that does this.
      </p>
    </aside>
  );
}
