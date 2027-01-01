// level-whitebox 第三人称测试角色（跑关测试用，不是正式玩法蓝图）。
#include "WBTestCharacter.h"

#include "Animation/AnimInstance.h"
#include "Camera/CameraComponent.h"
#include "Components/CapsuleComponent.h"
#include "Components/InputComponent.h"
#include "Components/SkeletalMeshComponent.h"
#include "Engine/SkeletalMesh.h"
#include "Engine/World.h"
#include "GameFramework/CharacterMovementComponent.h"
#include "GameFramework/Controller.h"
#include "GameFramework/SpringArmComponent.h"
#include "UObject/ConstructorHelpers.h"

#include "WBTestCharacterMetrics.h"

AWBTestCharacter::AWBTestCharacter()
{
	// ---- 胶囊：metrics.capsuleRadius / capsuleHalfHeight（蹲姿半高另设 60） ----
	GetCapsuleComponent()->InitCapsuleSize(WB_TEST_CAPSULE_RADIUS, WB_TEST_CAPSULE_HALF_HEIGHT);

	bUseControllerRotationPitch = false;
	bUseControllerRotationYaw = false;
	bUseControllerRotationRoll = false;

	// 默认值取生成的 metrics 常量（对账脚本要求 CDO 与 metrics 一致）
	WalkSpeed = WB_TEST_WALK_SPEED;
	RunSpeed = WB_TEST_RUN_SPEED;
	JumpZVelocity = WB_TEST_JUMP_Z;
	Gravity = WB_TEST_GRAVITY;
	ApexHangTime = WB_TEST_APEX_HANG_TIME;
	MaxStep = WB_TEST_MAX_STEP;
	MaxSlopeDeg = WB_TEST_MAX_SLOPE_DEG;
	CameraArm = WB_TEST_CAMERA_ARM;

	UCharacterMovementComponent* Move = GetCharacterMovement();
	Move->bOrientRotationToMovement = true;
	Move->RotationRate = FRotator(0.f, 500.f, 0.f);
	Move->MaxWalkSpeed = WalkSpeed;
	Move->MaxWalkSpeedCrouched = WalkSpeed * 0.5f;
	Move->MinAnalogWalkSpeed = 20.f;
	Move->JumpZVelocity = JumpZVelocity;
	BaseGravityScale = FMath::Abs(Gravity) / 980.f;
	Move->GravityScale = BaseGravityScale;
	Move->AirControl = 0.35f;
	Move->MaxStepHeight = MaxStep;
	Move->SetWalkableFloorAngle(MaxSlopeDeg);
	Move->BrakingDecelerationWalking = 2000.f;
	Move->BrakingDecelerationFalling = 1500.f;
	Move->GroundFriction = 8.f;
	Move->SetCrouchedHalfHeight(60.f);
	Move->NavAgentProps.bCanCrouch = true;

	// ---- 相机：臂长 = metrics.cameraArm ----
	CameraBoom = CreateDefaultSubobject<USpringArmComponent>(TEXT("CameraBoom"));
	CameraBoom->SetupAttachment(RootComponent);
	CameraBoom->TargetArmLength = CameraArm;
	CameraBoom->bUsePawnControlRotation = true;
	CameraBoom->bDoCollisionTest = true;

	FollowCamera = CreateDefaultSubobject<UCameraComponent>(TEXT("FollowCamera"));
	FollowCamera->SetupAttachment(CameraBoom, USpringArmComponent::SocketName);
	FollowCamera->bUsePawnControlRotation = false;
	FollowCamera->SetFieldOfView(90.f);

	// ---- 外观：引擎自带的 Mannequin（只影响看得到的样子，不影响 3C 数值） ----
	static ConstructorHelpers::FObjectFinder<USkeletalMesh> MannequinMeshFinder(
		TEXT("/Game/Mannequin/Character/Mesh/SK_Mannequin.SK_Mannequin"));
	if (MannequinMeshFinder.Succeeded())
	{
		GetMesh()->SetSkeletalMesh(MannequinMeshFinder.Object, false);
	}
	GetMesh()->SetRelativeLocationAndRotation(
		FVector(0.f, 0.f, -WB_TEST_CAPSULE_HALF_HEIGHT), FRotator(0.f, -90.f, 0.f));
	GetMesh()->SetCollisionEnabled(ECollisionEnabled::NoCollision);
	GetMesh()->SetGenerateOverlapEvents(false);

	PrimaryActorTick.bCanEverTick = true;
}

void AWBTestCharacter::BeginPlay()
{
	Super::BeginPlay();

	// 有模板动画蓝图就接上；没有就保持静止姿态，不影响走跑跳。
	if (UClass* AnimClass = LoadClass<UAnimInstance>(
			nullptr, TEXT("/Game/Mannequin/Animations/ThirdPerson_AnimBP.ThirdPerson_AnimBP_C")))
	{
		GetMesh()->SetAnimInstanceClass(AnimClass);
	}
}

void AWBTestCharacter::Tick(float DeltaSeconds)
{
	Super::Tick(DeltaSeconds);

	UpdateLocomotionSpeed();
	UpdateApexHang(DeltaSeconds);

	// 蹲是按住：按住蹲下、松开站起（头顶被挡时落地后自动补蹲 / 走出去自动站起）
	if (bWantsToCrouch)
	{
		if (!bIsCrouched && CanCrouch())
		{
			bWantsToSprint = false;
			Crouch();
		}
	}
	else if (bIsCrouched)
	{
		UnCrouch();
	}

	// 蹲下时胶囊中心下沉，相机枢轴补回同样的高度（相机不跟着往下掉）
	if (CameraBoom)
	{
		const float CurrentHalfHeight = GetCapsuleComponent()->GetUnscaledCapsuleHalfHeight();
		CameraBoom->SocketOffset.Z = FMath::Max(0.f, WB_TEST_CAPSULE_HALF_HEIGHT - CurrentHalfHeight);
	}
}

void AWBTestCharacter::SetupPlayerInputComponent(UInputComponent* PlayerInputComponent)
{
	Super::SetupPlayerInputComponent(PlayerInputComponent);
	if (!PlayerInputComponent)
	{
		return;
	}

	// 键鼠映射见 Config/DefaultInput.ini（由 new_project.py 写入）
	PlayerInputComponent->BindAxis(TEXT("MoveForward"), this, &AWBTestCharacter::MoveForward);
	PlayerInputComponent->BindAxis(TEXT("MoveRight"), this, &AWBTestCharacter::MoveRight);
	PlayerInputComponent->BindAxis(TEXT("Turn"), this, &AWBTestCharacter::Turn);
	PlayerInputComponent->BindAxis(TEXT("LookUp"), this, &AWBTestCharacter::LookUp);

	PlayerInputComponent->BindAction(TEXT("Jump"), IE_Pressed, this, &AWBTestCharacter::OnJumpPressed);
	PlayerInputComponent->BindAction(TEXT("Jump"), IE_Released, this, &AWBTestCharacter::OnJumpReleased);
	PlayerInputComponent->BindAction(TEXT("Sprint"), IE_Pressed, this, &AWBTestCharacter::OnSprintPressed);
	PlayerInputComponent->BindAction(TEXT("Sprint"), IE_Released, this, &AWBTestCharacter::OnSprintReleased);
	PlayerInputComponent->BindAction(TEXT("Crouch"), IE_Pressed, this, &AWBTestCharacter::OnCrouchPressed);
	PlayerInputComponent->BindAction(TEXT("Crouch"), IE_Released, this, &AWBTestCharacter::OnCrouchReleased);
}

// ---------------------------------------------------------------- 输入

void AWBTestCharacter::MoveForward(float Value)
{
	if (FMath::IsNearlyZero(Value) || !Controller)
	{
		return;
	}
	const FRotator YawRotation(0.f, Controller->GetControlRotation().Yaw, 0.f);
	AddMovementInput(FRotationMatrix(YawRotation).GetUnitAxis(EAxis::X), Value);
}

void AWBTestCharacter::MoveRight(float Value)
{
	if (FMath::IsNearlyZero(Value) || !Controller)
	{
		return;
	}
	const FRotator YawRotation(0.f, Controller->GetControlRotation().Yaw, 0.f);
	AddMovementInput(FRotationMatrix(YawRotation).GetUnitAxis(EAxis::Y), Value);
}

void AWBTestCharacter::Turn(float Value)
{
	AddControllerYawInput(Value);
}

void AWBTestCharacter::LookUp(float Value)
{
	AddControllerPitchInput(Value);
}

void AWBTestCharacter::OnJumpPressed()
{
	bApexHangUsed = false;
	Jump();
}

void AWBTestCharacter::OnJumpReleased()
{
	StopJumping();
}

void AWBTestCharacter::OnSprintPressed()
{
	if (!bIsCrouched)
	{
		bWantsToSprint = true;
	}
}

void AWBTestCharacter::OnSprintReleased()
{
	bWantsToSprint = false;
}

void AWBTestCharacter::OnCrouchPressed()
{
	bWantsToCrouch = true;
	if (!bIsCrouched && CanCrouch())
	{
		bWantsToSprint = false;
		Crouch();
	}
}

void AWBTestCharacter::OnCrouchReleased()
{
	bWantsToCrouch = false;
}

// ---------------------------------------------------------------- 3C

void AWBTestCharacter::UpdateLocomotionSpeed()
{
	UCharacterMovementComponent* Move = GetCharacterMovement();
	if (!Move)
	{
		return;
	}
	Move->MaxWalkSpeed = (bWantsToSprint && !bIsCrouched) ? RunSpeed : WalkSpeed;
	Move->MaxWalkSpeedCrouched = WalkSpeed * 0.5f;
}

void AWBTestCharacter::UpdateApexHang(float DeltaSeconds)
{
	UCharacterMovementComponent* Move = GetCharacterMovement();
	if (!Move)
	{
		return;
	}

	if (!Move->IsFalling())
	{
		if (bApexHangActive)
		{
			bApexHangActive = false;
			Move->GravityScale = BaseGravityScale;
		}
		return;
	}

	// 上升末期垂直速度掉到阈值以下：卸掉重力一个 apexHangTime 窗，制造顶点滞空。
	const float ApexHangSpeedThreshold = 200.f;
	if (!bApexHangUsed && Move->Velocity.Z > 0.f && Move->Velocity.Z <= ApexHangSpeedThreshold)
	{
		bApexHangUsed = true;
		bApexHangActive = true;
		ApexHangRemaining = ApexHangTime;
		Move->GravityScale = 0.f;
	}

	if (bApexHangActive)
	{
		ApexHangRemaining -= DeltaSeconds;
		if (ApexHangRemaining <= 0.f)
		{
			bApexHangActive = false;
			Move->GravityScale = BaseGravityScale;
		}
	}
}
