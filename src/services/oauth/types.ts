export type OAuthTokens = {
  accessToken?: string
  refreshToken?: string
  idToken?: string
  expiresAt?: number
  [key: string]: unknown
}

export type SubscriptionType =
  | 'free'
  | 'pro'
  | 'max'
  | 'team'
  | 'enterprise'
  | 'unknown'
  | string

export type OAuthProfileResponse = {
  email?: string
  organization?: string
  subscriptionType?: SubscriptionType
  [key: string]: unknown
}

export type ReferrerRewardInfo = {
  totalCredits?: number
  currency?: string
  [key: string]: unknown
}

export type ReferralRedemptionsResponse = {
  redemptions?: Array<Record<string, unknown>>
  rewardInfo?: ReferrerRewardInfo
  [key: string]: unknown
}
