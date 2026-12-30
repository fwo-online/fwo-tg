import mongoose from 'mongoose';
import { type Prof, profsData } from '@/data/profs';
import { connect } from '@/models';
import { CharModel } from '@/models/character';

const validExperience = {
  $expr: { $and: [{ $isNumber: '$exp' }, { $gte: ['$exp', 0] }] },
};

export type StarterMagicsByProf = Partial<Record<Prof, Record<string, number>>>;

export function getStarterMagicsByProf(
  profs: Record<Prof, { mag?: Record<string, number> }> = profsData,
): StarterMagicsByProf {
  const result: StarterMagicsByProf = {};

  for (const prof of Object.keys(profs) as Prof[]) {
    const starterMagics = profs[prof].mag;
    if (starterMagics && Object.keys(starterMagics).length > 0) {
      result[prof] = { ...starterMagics };
    }
  }

  return result;
}

export type StarterMagicsSwitchBranch = {
  case: { $eq: [string, Prof] };
  then: Record<string, number>;
};

export type StarterMagicsSetExpression =
  | {
      $switch: {
        branches: StarterMagicsSwitchBranch[];
        default: Record<string, never>;
      };
    }
  | Record<string, never>;

export function getStarterMagicsSetExpression(
  starterByProf: StarterMagicsByProf = getStarterMagicsByProf(),
): StarterMagicsSetExpression {
  const branches = (Object.entries(starterByProf) as [Prof, Record<string, number>][]).map(
    ([prof, magics]): StarterMagicsSwitchBranch => ({
      case: { $eq: ['$prof', prof] },
      // biome-ignore lint/suspicious/noThenProperty: MongoDB $switch requires a `then` branch field
      then: magics,
    }),
  );

  if (branches.length === 0) {
    return {};
  }

  return {
    $switch: {
      branches,
      default: {},
    },
  };
}

export function buildResetAbilitiesPipeline(
  starterByProf: StarterMagicsByProf = getStarterMagicsByProf(),
) {
  return [
    {
      $set: {
        magics: getStarterMagicsSetExpression(starterByProf),
        skills: {},
        passiveSkills: {},
        // MongoDB $round uses banker's rounding; XP is non-negative, so adding
        // 0.5 and flooring matches Math.round(exp / 100) in CharacterResources.
        bonus: { $floor: { $add: [{ $divide: ['$exp', 100] }, 0.5] } },
      },
    },
  ];
}

async function main() {
  await connect();
  if (mongoose.connection.readyState !== 1) {
    throw new Error('Could not connect to MongoDB');
  }

  try {
    const result = await CharModel.collection.updateMany(
      validExperience,
      buildResetAbilitiesPipeline(),
    );
    console.log(`Reset abilities on ${result.modifiedCount} characters`);
    const skipped = await CharModel.collection.countDocuments({
      $nor: [validExperience],
    });
    if (skipped > 0) {
      console.warn(`${skipped} characters have invalid experience and need manual review`);
    }
  } finally {
    await mongoose.disconnect();
  }
}

if (import.meta.main) {
  void main().catch((error: unknown) => {
    console.error(error);
    process.exitCode = 1;
  });
}
