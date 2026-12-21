/** «1 día», «3 días». */
export const cuentaDe = (n: number, singular: string, plural: string): string => `${n} ${n === 1 ? singular : plural}`;
