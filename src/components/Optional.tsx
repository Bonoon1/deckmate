"use client";

import { Component } from "react";

/**
 * For what a screen can do without. When player data is damaged this part disappears,
 * so the screen itself still opens, or explains the problem and offers a way out.
 */
export class Optional extends Component<{ children: React.ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError = () => ({ failed: true });
  render() {
    return this.state.failed ? null : this.props.children;
  }
}
