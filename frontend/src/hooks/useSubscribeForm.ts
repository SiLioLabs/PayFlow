import { useCallback, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useFormValidation } from './useFormValidation';
import { useToast } from './useToast';
import { useWallet } from './useWallet';
import { getSubscriptionFee, getAllowance, subscribe } from '../services/subscriptionService';
import type { SubscribeFormValues, SubscriptionFee, Allowance } from '../types/subscription';

export interface UseSubscribeFormOptions {
  merchantId?: string;
  onSuccess?: () => void;
}

export interface UseSubscribeFormResult {
  values: SubscribeFormValues;
  touched: Record<keyof SubscribeFormValues, boolean>;
  errors: Partial<Record<keyof SubscribeFormValues, string>>;
  isValid: boolean;
  isSubmitting: boolean;
  isLoadingFee: boolean;
  isLoadingAllowance: boolean;
  fee: SubscriptionFee | null;
  allowance: Allowance | null;
  trialDays: number;
  showConfirm: boolean;
  handleChange: (field: keyof SubscribeFormValues, value: string | number | boolean) => void;
  handleBlur: (field: keyof SubscribeFormValues) => void;
  handleSubmit: (event?: React.FormEvent) => void;
  handleConfirm: () => void;
  handleCancelConfirm: () => void;
  resetForm: () => void;
}

const DEFAULT_VALUES: SubscribeFormValues = {
  merchantId: '',
  planId: '',
  amount: '',
  interval: 'monthly',
  email: '',
  autoRenew: true,
};

export function useSubscribeForm(options: UseSubscribeFormOptions = {}): UseSubscribeFormResult {
  const { merchantId: initialMerchantId, onSuccess } = options;
  const [searchParams] = useSearchParams();
  const { showToast } = useToast();
  const { address, isConnected } = useWallet();

  const [values, setValues] = useState<SubscribeFormValues>(() => ({
    ...DEFAULT_VALUES,
    merchantId: initialMerchantId ?? searchParams.get('merchantId') ?? '',
    planId: searchParams.get('planId') ?? '',
    amount: searchParams.get('amount') ?? '',
    interval: searchParams.get('interval') ?? DEFAULT_VALUES.interval,
  }));
  const [touched, setTouched] = useState<Record<keyof SubscribeFormValues, boolean>>({
    merchantId: false,
    planId: false,
    amount: false,
    interval: false,
    email: false,
    autoRenew: false,
  });
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isLoadingFee, setIsLoadingFee] = useState(false);
  const [isLoadingAllowance, setIsLoadingAllowance] = useState(false);
  const [fee, setFee] = useState<SubscriptionFee | null>(null);
  const [allowance, setAllowance] = useState<Allowance | null>(null);
  const [trialDays, setTrialDays] = useState<number>(0);
  const [showConfirm, setShowConfirm] = useState(false);

  const { errors, isValid } = useFormValidation(values);

  // Sync link params into form state when they change.
  useEffect(() => {
    const paramMerchantId = searchParams.get('merchantId');
    const paramPlanId = searchParams.get('planId');
    const paramAmount = searchParams.get('amount');
    const paramInterval = searchParams.get('interval');

    setValues((prev) => {
      const next = { ...prev };
      if (paramMerchantId && paramMerchantId !== prev.merchantId) next.merchantId = paramMerchantId;
      if (paramPlanId && paramPlanId !== prev.planId) next.planId = paramPlanId;
      if (paramAmount && paramAmount !== prev.amount) next.amount = paramAmount;
      if (paramInterval && paramInterval !== prev.interval) next.interval = paramInterval;
      return next;
    });
  }, [searchParams]);

  // Load subscription fee when merchant/plan/interval changes.
  useEffect(() => {
    let cancelled = false;
    if (!values.merchantId || !values.planId) {
      setFee(null);
      return;
    }

    setIsLoadingFee(true);
    getSubscriptionFee({
      merchantId: values.merchantId,
      planId: values.planId,
      interval: values.interval,
    })
      .then((result) => {
        if (cancelled) return;
        setFee(result);
        setTrialDays(result?.trialDays ?? 0);
      })
      .catch(() => {
        if (cancelled) return;
        setFee(null);
        showToast({ type: 'error', message: 'Failed to load subscription fee.' });
      })
      .finally(() => {
        if (!cancelled) setIsLoadingFee(false);
      });

    return () => {
      cancelled = true;
    };
  }, [values.merchantId, values.planId, values.interval, showToast]);

  // Load allowance when wallet is connected and merchant is known.
  useEffect(() => {
    let cancelled = false;
    if (!isConnected || !address || !values.merchantId) {
      setAllowance(null);
      return;
    }

    setIsLoadingAllowance(true);
    getAllowance({ address, merchantId: values.merchantId })
      .then((result) => {
        if (cancelled) return;
        setAllowance(result);
      })
      .catch(() => {
        if (cancelled) return;
        setAllowance(null);
      })
      .finally(() => {
        if (!cancelled) setIsLoadingAllowance(false);
      });

    return () => {
      cancelled = true;
    };
  }, [isConnected, address, values.merchantId]);

  const handleChange = useCallback(
    (field: keyof SubscribeFormValues, value: string | number | boolean) => {
      setValues((prev) => ({ ...prev, [field]: value }));
    },
    [],
  );

  const handleBlur = useCallback((field: keyof SubscribeFormValues) => {
    setTouched((prev) => ({ ...prev, [field]: true }));
  }, []);

  const resetForm = useCallback(() => {
    setValues({ ...DEFAULT_VALUES });
    setTouched({
      merchantId: false,
      planId: false,
      amount: false,
      interval: false,
      email: false,
      autoRenew: false,
    });
    setShowConfirm(false);
  }, []);

  const handleSubmit = useCallback(
    (event?: React.FormEvent) => {
      event?.preventDefault();
      setTouched({
        merchantId: true,
        planId: true,
        amount: true,
        interval: true,
        email: true,
        autoRenew: true,
      });

      if (!isValid) {
        showToast({ type: 'error', message: 'Please fix the highlighted fields.' });
        return;
      }

      if (!isConnected) {
        showToast({ type: 'error', message: 'Please connect your wallet first.' });
        return;
      }

      setShowConfirm(true);
    },
    [isValid, isConnected, showToast],
  );

  const handleCancelConfirm = useCallback(() => {
    setShowConfirm(false);
  }, []);

  const handleConfirm = useCallback(() => {
    if (isSubmitting) return;

    setIsSubmitting(true);
    subscribe({
      ...values,
      address: address ?? '',
      trialDays,
    })
      .then(() => {
        showToast({ type: 'success', message: 'Subscription created successfully.' });
        setShowConfirm(false);
        onSuccess?.();
      })
      .catch((error: unknown) => {
        const message =
          error instanceof Error ? error.message : 'Failed to create subscription.';
        showToast({ type: 'error', message });
      })
      .finally(() => {
        setIsSubmitting(false);
      });
  }, [isSubmitting, values, address, trialDays, showToast, onSuccess]);

  return useMemo(
    () => ({
      values,
      touched,
      errors,
      isValid,
      isSubmitting,
      isLoadingFee,
      isLoadingAllowance,
      fee,
      allowance,
      trialDays,
      showConfirm,
      handleChange,
      handleBlur,
      handleSubmit,
      handleConfirm,
      handleCancelConfirm,
      resetForm,
    }),
    [
      values,
      touched,
      errors,
      isValid,
      isSubmitting,
      isLoadingFee,
      isLoadingAllowance,
      fee,
      allowance,
      trialDays,
      showConfirm,
      handleChange,
      handleBlur,
      handleSubmit,
      handleConfirm,
      handleCancelConfirm,
      resetForm,
    ],
  );
}

export default useSubscribeForm;