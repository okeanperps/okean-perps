/**
 * The main networks the quantum account helpers refuse: quantum accounts run on the testnets only
 * for now. The SDK's chain list, by ID: the helpers read nothing else from it.
 */
export const chains = [{ id: 4663 }, { id: 99901 }] as const;
