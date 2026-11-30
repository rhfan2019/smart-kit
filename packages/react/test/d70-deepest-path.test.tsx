/**
 * D70: `/deepestPath` of the internal model (sap.fe.core.rootView.RootViewBaseController onContextBoundToView): it
 * follows the object page bound last unless that page's path leads to it (closing a sub-object keeps the deeper path).
 */
import { act, render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { SmartKitProvider, useDeepestPath, useSmartKit, type InternalModel } from '../src/context/SmartKitProvider';

describe('D70 internal model /deepestPath (FE onContextBoundToView)', () => {
  it('a bound path replaces it unless it is a sub-path of it; paths carry the service, the leading slash does not count', () => {
    let internal: InternalModel | undefined;
    let deepest: string | undefined;
    const Probe = () => { internal = useSmartKit().internal; deepest = useDeepestPath(); return null; };
    render(<SmartKitProvider services={{}} locale="en" namespace="d70"><Probe /></SmartKitProvider>);
    expect(deepest).toBeUndefined();
    act(() => internal!.contextBound("Orders('1')", 's'));
    expect(deepest).toBe("s:/Orders('1')");
    // the sub-object page
    act(() => internal!.contextBound("/Orders('1')/_Items(10)", 's'));
    expect(deepest).toBe("s:/Orders('1')/_Items(10)");
    // back to the object only: the deeper path stays (its row in the items table stays navigated)
    act(() => internal!.contextBound("Orders('1')", 's'));
    expect(deepest).toBe("s:/Orders('1')/_Items(10)");
    // another object
    act(() => internal!.contextBound("Orders('10')", 's'));
    expect(deepest).toBe("s:/Orders('10')");
    // the same path of another service is another object
    act(() => internal!.contextBound("Orders('10')", 't'));
    expect(deepest).toBe("t:/Orders('10')");
  });
});
