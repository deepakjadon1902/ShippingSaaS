import { useState } from "react";
import { Link, useLocation, useNavigate } from "react-router";
import { authApi, type ResetFields } from "@/services/auth-api";
import { AuthField, AuthLayout, Notice, Submit, textLink, useAuthForm, useEmailToken } from "./forms";

function EmailRequestForm({ purpose }: { purpose: "verification" | "reset" }) {
  const form = useAuthForm({ email: "" });
  const [submitted, setSubmitted] = useState(false);
  return <form className="space-y-4" onSubmit={form.submit(async ({ email }) => {
    setSubmitted(false);
    if (purpose === "verification") await authApi.resendVerification(email);
    else await authApi.forgotPassword(email);
    setSubmitted(true);
  })}>
    {submitted && <Notice>If this address is eligible, check your inbox for a link.</Notice>}
    {form.error && <Notice error>{form.error}</Notice>}
    <AuthField label="Email address" type="email" autoComplete="email" maxLength={254} required
      error={form.formState.errors.email?.message} field={form.register("email")} />
    <Submit busy={form.formState.isSubmitting}>
      {purpose === "verification" ? "Request a verification link" : "Request a reset link"}
    </Submit>
  </form>;
}

export function VerifyEmail() {
  const token = useEmailToken();
  const location = useLocation();
  const form = useAuthForm<Record<string, never>>({});
  const [verified, setVerified] = useState(false);
  const delivery = location.state?.emailDelivery;
  return <AuthLayout title="Verify your email" help="Verify this address to confirm ownership of your account."
    footer={<Link className={textLink} to="/login">Go to sign in</Link>}>
    <div className="space-y-5">
      {delivery === "accepted" && !verified && <Notice>Check your inbox for a verification link.</Notice>}
      {delivery === "unavailable" && !verified && <Notice error>
        Your account was created, but the verification email could not be delivered. Check the mail sender configuration, then request another link here.
      </Notice>}
      {verified ? <Notice>Your email is verified. You can now sign in.</Notice> : <>
        {token && <form className="space-y-4" onSubmit={form.submit(async () => {
          await authApi.verifyEmail(token);
          setVerified(true);
        })}>
          {form.error && <Notice error>{form.error}</Notice>}
          <Submit busy={form.formState.isSubmitting}>Verify email address</Submit>
        </form>}
        {(!token || form.error) && <EmailRequestForm purpose="verification" />}
      </>}
    </div>
  </AuthLayout>;
}

export function ForgotPassword() {
  const [email, setEmail] = useState("");
  const [step, setStep] = useState<"email" | "otp">("email");
  const request = useAuthForm({ email: "" });
  const otp = useAuthForm({ otp: "" });
  return <AuthLayout title="Forgot password?" help={step === "email" ? "Enter your registered email to receive a secure verification code." : "Enter the 6-digit code sent to your registered email."}
    footer={<Link className={textLink} to="/login">Back to sign in</Link>}>
    <div className="space-y-5">
      {step === "email" ? <form className="space-y-4" onSubmit={request.submit(async ({ email: value }) => {
        await authApi.forgotPassword(value);
        setEmail(value);
        setStep("otp");
      })}>
        {request.error && <Notice error>{request.error}</Notice>}
        <AuthField label="Email address" type="email" autoComplete="email" maxLength={254} required
          error={request.formState.errors.email?.message} field={request.register("email")} />
        <Submit busy={request.formState.isSubmitting}>Send verification code</Submit>
        <p className="text-center text-xs leading-5 text-[#607177]">For your security, password recovery can be requested once per account each day. The code expires in 10 minutes.</p>
      </form> : <form className="space-y-4" onSubmit={otp.submit(async ({ otp: code }) => {
        const result = await authApi.verifyResetOtp(email, code);
        window.location.assign(`/reset-password#token=${result.token}`);
      })}>
        <Notice>If this address is eligible, a 6-digit code was sent to <strong>{email}</strong>.</Notice>
        {otp.error && <Notice error>{otp.error}</Notice>}
        <AuthField label="Verification code" type="text" inputMode="numeric" pattern="[0-9]{6}" autoComplete="one-time-code" maxLength={6} required
          error={otp.formState.errors.otp?.message} field={otp.register("otp")} />
        <Submit busy={otp.formState.isSubmitting}>Verify code</Submit>
        <button type="button" className="w-full text-sm font-semibold text-[#087d71] hover:underline" onClick={() => { setStep("email"); otp.reset(); }}>Use a different email</button>
      </form>}
    </div>
  </AuthLayout>;
}

export function ResetPassword() {
  const token = useEmailToken();
  const navigate = useNavigate();
  const form = useAuthForm<ResetFields>({ password: "", passwordConfirmation: "" });
  return <AuthLayout title="Create a new password" help="Choose a password of at least 12 characters."
    footer={<Link className={textLink} to="/forgot-password">Request a new reset code</Link>}>
    {!token ? <Notice error>Verify the code from your email on the forgot password page to continue.</Notice>
      : <form className="space-y-4" onSubmit={form.submit(async (fields) => {
        if (fields.password !== fields.passwordConfirmation) {
          form.setError("passwordConfirmation", { message: "Passwords must match." }, { shouldFocus: true });
          return;
        }
        await authApi.resetPassword(token, fields);
        void navigate("/login", { state: { passwordReset: true }, replace: true });
      })}>
        {form.error && <Notice error>{form.error}</Notice>}
        <AuthField label="New password" type="password" autoComplete="new-password" minLength={12} maxLength={128} required
          error={form.formState.errors.password?.message} field={form.register("password")} />
        <AuthField label="Confirm new password" type="password" autoComplete="new-password" maxLength={128} required
          error={form.formState.errors.passwordConfirmation?.message} field={form.register("passwordConfirmation")} />
        <Submit busy={form.formState.isSubmitting}>Update password</Submit>
      </form>}
  </AuthLayout>;
}
