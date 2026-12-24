export class ReportNotFoundError extends Error {
  constructor(message = 'Report not found.') {
    super(message);
    this.name = 'ReportNotFoundError';
  }
}

export class ReportValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ReportValidationError';
  }
}
