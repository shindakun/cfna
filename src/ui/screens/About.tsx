import { useServices } from '../hooks';
import { Page, Section } from '../parts';

/** The attribution lines come from docs/SOURCES.md. The licences require them. */
export function Credits() {
  return (
    <Page title="Credits">
      <Section title="Map data">
        <ul class="data-list">
          <li>
            <strong>Place positions</strong>
            <span>
              GeoNames, <a href="https://www.geonames.org/">www.geonames.org</a>, CC BY 4.0.
              Changed.
            </span>
          </li>
          <li>
            <strong>Soil</strong>
            <span>
              SoilGrids, ISRIC World Soil Information,{' '}
              <a href="https://soilgrids.org/">soilgrids.org</a>, CC BY 4.0. Changed.
            </span>
          </li>
          <li>
            <strong>Land use in 1940</strong>
            <span>
              HYDE 3.2.1, Klein Goldewijk and others (2017), CC BY 3.0,{' '}
              <a href="https://doi.org/10.17026/dans-25g-gez3">doi.org/10.17026/dans-25g-gez3</a>.
              Changed.
            </span>
          </li>
        </ul>
        <p>"Changed" means that CFNA moved the data to a hex grid.</p>
        <p>
          Licences: <a href="https://creativecommons.org/licenses/by/4.0/">CC BY 4.0</a>,{' '}
          <a href="https://creativecommons.org/licenses/by/3.0/">CC BY 3.0</a>.
        </p>
      </Section>
      <Section title="Public domain data">
        <p>
          Natural Earth supplies the coast, the lakes and the rivers. ETOPO 2022 of NOAA supplies
          the elevation. The surficial geology of Africa of the USGS supplies a part of the sand
          seas.
        </p>
      </Section>
      <Section title="Software">
        <p>
          CFNA uses three.js, Preact, fflate, @noble/hashes and @noble/ed25519. Each has the MIT
          licence.
        </p>
      </Section>
      <Section title="Design">
        <p>
          CFNA is an original design. All art is drawn for this project. The board wargames of the
          1970s are the inspiration for the scale and the depth.
        </p>
      </Section>
    </Page>
  );
}

export function About() {
  const { buildVersion, rulesVersion } = useServices();
  return (
    <Page title="About">
      <Section title="Versions">
        <dl class="facts">
          <dt>Build</dt>
          <dd>{buildVersion}</dd>
          <dt>Rules version</dt>
          <dd>{rulesVersion}</dd>
        </dl>
        <p>
          A game keeps the rules version that it started with. All players of a game must use a
          build with the same rules version.
        </p>
      </Section>
      <Section title="How a turn works">
        <ol class="steps">
          <li>Each player seals the orders and posts one link. Nobody can read sealed orders.</li>
          <li>When all sealed orders are in, each player posts a second link that opens them.</li>
          <li>Each browser computes the same result. The next window starts.</li>
        </ol>
        <p>There is no server and no account. Your games stay on this device.</p>
      </Section>
      <Section title="Keys on the map">
        <dl class="facts">
          <dt>Arrow keys</dt>
          <dd>Move the selected hex</dd>
          <dt>+ and -</dt>
          <dd>Zoom</dd>
          <dt>Enter</dt>
          <dd>Select the next unit in the hex</dd>
          <dt>U, F, M</dt>
          <dd>Go to the unit, formation or mail panel</dd>
        </dl>
        <p>The keys work while the map has the focus. Press Tab to go to the map.</p>
      </Section>
    </Page>
  );
}
