import { Component, type ReactNode } from "react";
import { select } from "../project/store";
import { Btn, Empty } from "../nx/kit";

/** Keeps the sidebar, save and undo working when one page fails to draw. */
export class Guard extends Component<{ children: ReactNode }, { error: Error | null }> {
  override state = { error: null as Error | null };
  static getDerivedStateFromError(error: Error) {
    return { error };
  }
  override render() {
    if (!this.state.error) return this.props.children;
    return (
      <main className="nx-main" style={{ display: "grid", placeItems: "center" }}>
        <Empty
          title="This page couldn't be drawn"
          action={
            <>
              <Btn sm onClick={() => this.setState({ error: null })}>
                Try again
              </Btn>
              <Btn sm onClick={() => select({ kind: "project" })}>
                Go to overview
              </Btn>
            </>
          }
        >
          The rest of the project is unaffected. {this.state.error.message}
        </Empty>
      </main>
    );
  }
}
